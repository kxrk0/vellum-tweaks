import Anthropic from '@anthropic-ai/sdk';
import { probeSignal } from './probe';
import { nativeFetch } from './native-fetch';
import { parseToolArgs } from './json-repair';
import type {
  Provider,
  StreamRequest,
  StreamChunk,
  ModelMetadata,
  Message,
  ContentBlock,
  ToolChoice
} from './types';

/**
 * Anthropic provider — native function calling + prompt caching + streaming.
 *
 * Cache strategy — three ephemeral breakpoints (limit is four):
 *  1. system prompt (static per session)
 *  2. last tool definition (groups the whole tools array with the system)
 *  3. last block of the last message — the MOVING breakpoint. Each agent
 *     iteration appends tool results and resends the entire history; the
 *     previous iteration's breakpoint makes that whole prefix a cache read
 *     (~10% of input cost) instead of a full-price resend, and the new
 *     breakpoint extends the entry for the next iteration.
 */

// NOTE on context window: held at 200k for all models on purpose. Claude's 1M
// window is gated behind the `anthropic-beta: context-1m-2025-08-07` header AND
// usage-tier eligibility. Claiming 1M here without both would make the compactor
// fire ~5x too late and let the prompt overflow the real 200k cap (a hard
// provider error). Surfacing 1M safely needs a per-workspace opt-in that sends
// the beta header — tracked as a follow-up; do NOT bump these to 1M unbacked.
/** Beta header that unlocks the 1M-token context window. */
export const CONTEXT_1M_BETA = 'context-1m-2025-08-07';

/** Beta header for interleaved thinking — lets Claude 4 models reason BETWEEN
 *  tool calls (think → call → read result → think → call), instead of only
 *  once at the start of the assistant turn. Materially better multi-step
 *  agentic decisions; only sent when extended thinking is on and the request
 *  carries tools (it does nothing without both). */
export const INTERLEAVED_THINKING_BETA = 'interleaved-thinking-2025-05-14';

/** The 1M context window when opted in (vs. the default 200k). */
export const CONTEXT_1M_WINDOW = 1_000_000;

/**
 * Whether a model can use the 1M context beta. Available on the larger Claude 4
 * models (Sonnet / Opus 4.x); Haiku and pre-4 models cap at 200k. Sending the
 * beta header for an unsupported model is a hard 400, so this gate is strict.
 */
export function supports1MContext(modelId: string): boolean {
  return /claude-(sonnet|opus)-4/i.test(modelId);
}

const MODELS: ModelMetadata[] = [
  {
    id: 'claude-sonnet-4-6',
    displayName: 'Claude Sonnet 4.6',
    contextWindow: 200_000,
    inputCostPerMTok: 3.0,
    outputCostPerMTok: 15.0,
    cacheHitDiscount: 0.1,
    supportsFunctionCalling: true,
    supportsParallelToolUse: true,
    supportsStreaming: true,
    supportsExtendedThinking: true
  },
  {
    id: 'claude-opus-4-7',
    displayName: 'Claude Opus 4.7',
    contextWindow: 200_000,
    inputCostPerMTok: 15.0,
    outputCostPerMTok: 75.0,
    cacheHitDiscount: 0.1,
    supportsFunctionCalling: true,
    supportsParallelToolUse: true,
    supportsStreaming: true,
    supportsExtendedThinking: true
  },
  {
    id: 'claude-opus-4-8',
    displayName: 'Claude Opus 4.8',
    contextWindow: 200_000,
    inputCostPerMTok: 15.0,
    outputCostPerMTok: 75.0,
    cacheHitDiscount: 0.1,
    supportsFunctionCalling: true,
    supportsParallelToolUse: true,
    supportsStreaming: true,
    supportsExtendedThinking: true
  },
  {
    id: 'claude-haiku-4-5-20251001',
    displayName: 'Claude Haiku 4.5',
    contextWindow: 200_000,
    inputCostPerMTok: 1.0,
    outputCostPerMTok: 5.0,
    cacheHitDiscount: 0.1,
    supportsFunctionCalling: true,
    supportsParallelToolUse: true,
    supportsStreaming: true,
    supportsExtendedThinking: false
  }
];

/** Anthropic requires a turn's reasoning to come back with it when tools were
 *  used, so these blocks travel and are billed. */
export class AnthropicProvider implements Provider {
  /** Effort becomes the extended-thinking budget (see `stream`). */
  readonly honoursEffort = true;
  readonly id = 'anthropic' as const;
  readonly displayName = 'Anthropic';
  readonly models = MODELS;
  /** `toAnthropic` passes content through unchanged, so reasoning travels. */
  readonly sendsThinking = true;

  async *stream(req: StreamRequest, apiKey: string): AsyncIterable<StreamChunk> {
    // nativeFetch: bypass the SDK's node-fetch@2 shim — see native-fetch.ts.
    const client = new Anthropic({ apiKey, fetch: nativeFetch });

    const systemBlocks = req.system
      ? [
          {
            type: 'text' as const,
            text: req.system,
            cache_control: { type: 'ephemeral' as const }
          }
        ]
      : undefined;

    const tools = (req.tools ?? []).map((t, i, arr) => ({
      name: t.name,
      description: t.description,
      input_schema: t.input_schema,
      // Cache the last tool definition so the entire tools array is
      // grouped under one cache breakpoint with the system prompt.
      ...(i === arr.length - 1 ? { cache_control: { type: 'ephemeral' as const } } : {})
    }));

    const messages = req.messages.map(toAnthropic) as Anthropic.MessageParam[];
    markConversationCacheBreakpoint(messages);

    // Decide if extended thinking is available for this model. We enable
    // it by default for thinking-capable models so users see the reasoning
    // surface without having to flip a setting. Budget is generous enough
    // for non-trivial steps (~30s of reasoning) but still well under our
    // 8k max_tokens cap. Anthropic requires temperature=1 when thinking
    // is on and forbids tool_choice='any' / 'tool' together with it.
    const meta = MODELS.find((m) => m.id === req.model);
    // Effort dial: low turns extended thinking OFF entirely (fast, cheap),
    // medium keeps the long-standing 4k budget, high triples it for the
    // hardest work. Callers that never set effort get the old behaviour.
    const effort = req.effort ?? 'medium';
    const useThinking = !!meta?.supportsExtendedThinking && effort !== 'low';
    const thinkingBudget = effort === 'high' ? 12000 : 4000;
    const maxTokens = Math.max(req.maxTokens ?? 8192, thinkingBudget + 2048);

    // 1M context is gated behind a beta header AND usage-tier eligibility, and
    // only on the larger Claude 4 models (not Haiku). Only attach the header
    // when the caller opted in and the model can use it — sending it for an
    // unsupported model is a hard 400. Interleaved thinking rides the same
    // header (comma-separated) whenever thinking + tools are both active.
    const betas: string[] = [];
    if (req.beta1M && supports1MContext(req.model)) betas.push(CONTEXT_1M_BETA);
    if (useThinking && tools.length > 0) betas.push(INTERLEAVED_THINKING_BETA);
    const betaHeaders = betas.length > 0 ? { 'anthropic-beta': betas.join(',') } : undefined;

    const stream = client.messages.stream(
      {
        model: req.model,
        max_tokens: maxTokens,
        ...(useThinking
          ? {
              thinking: { type: 'enabled' as const, budget_tokens: thinkingBudget },
              temperature: 1
            }
          : req.temperature !== undefined
            ? { temperature: req.temperature }
            : {}),
        ...(systemBlocks ? { system: systemBlocks } : {}),
        ...(tools.length > 0 ? { tools } : {}),
        // Extended thinking forbids tool_choice 'any' / 'tool' — sending them
        // together is a hard 400. Drop the constraint to 'auto' when thinking
        // is on so a future caller can't trip the guard.
        ...(req.toolChoice && !(useThinking && (req.toolChoice.type === 'any' || req.toolChoice.type === 'tool'))
          ? { tool_choice: toAnthropicChoice(req.toolChoice) }
          : {}),
        messages
      },
      { signal: req.signal, ...(betaHeaders ? { headers: betaHeaders } : {}) }
    );

    // Track partial tool inputs so we can emit a final input on stop.
    const partialInputs = new Map<string, string>();
    // Map content_block index → tool_use id. Anthropic's parallel_tool_use
    // streams several tool_use blocks in one turn, each with its own index;
    // input_json_delta events route by index. Without this map, deltas for
    // block 0 would land in block 1's accumulator (data corruption).
    const blockIdByIndex = new Map<number, string>();
    // Track thinking blocks per index — Anthropic streams the signature
    // as a separate signature_delta event near the end of the block.
    const thinkingByIndex = new Map<number, { signature: string }>();

    for await (const event of stream) {
      switch (event.type) {
        case 'message_start': {
          // Anthropic reports three DISJOINT counters; every other adapter
          // here reports a total with the cached part inside it. The contract
          // on `StreamChunk.usage` is the second, so the fold happens once,
          // at the boundary, rather than in each of the two readers that
          // divide or sum these.
          //
          // A counter the provider did not mention stays absent: `?? 0` would
          // tell `promptCacheRate` that a request with no cache in play
          // scored a 0% hit, which is the rule `inputTokens` states one file
          // over — a number nobody reported is not the number zero.
          const u = event.message.usage;
          // The SDK types both counters `number | null`; `?? undefined` keeps a
          // real 0 and turns "the field was null" into absent, which is what
          // the contract means by "nobody reported it".
          const read = u.cache_read_input_tokens ?? undefined;
          const written = u.cache_creation_input_tokens ?? undefined;
          yield {
            type: 'message-start',
            usage: {
              inputTokens: u.input_tokens + (read ?? 0) + (written ?? 0),
              ...(read !== undefined ? { cacheReadTokens: read } : {}),
              ...(written !== undefined ? { cacheWriteTokens: written } : {})
            }
          };
          break;
        }

        case 'content_block_start':
          if (event.content_block.type === 'tool_use') {
            partialInputs.set(event.content_block.id, '');
            blockIdByIndex.set(event.index, event.content_block.id);
            yield {
              type: 'tool-use-start',
              id: event.content_block.id,
              name: event.content_block.name
            };
          } else if (event.content_block.type === 'thinking') {
            // first token in a thinking block — opens the channel
            thinkingByIndex.set(event.index, { signature: '' });
            yield { type: 'thinking-delta', text: '' };
          }
          break;

        case 'content_block_delta':
          if (event.delta.type === 'text_delta') {
            yield { type: 'text-delta', text: event.delta.text };
          } else if (event.delta.type === 'thinking_delta') {
            yield { type: 'thinking-delta', text: event.delta.thinking };
          } else if (event.delta.type === 'signature_delta') {
            // Final crypto-signature for the active thinking block. We
            // accumulate per index because Anthropic can produce multiple
            // thinking blocks in one response (rare but spec'd).
            const slot = thinkingByIndex.get(event.index);
            if (slot) slot.signature += event.delta.signature;
          } else if (event.delta.type === 'input_json_delta') {
            // partial tool argument JSON. We accumulate so the final
            // parse only happens on stop, but we also surface the partial
            // string so the UI can render a live "X is being called…".
            const blockId = (blockIdByIndex.get(event.index) ?? null);
            if (blockId) {
              const next = (partialInputs.get(blockId) ?? '') + event.delta.partial_json;
              partialInputs.set(blockId, next);
              yield {
                type: 'tool-input-delta',
                id: blockId,
                partialJson: event.delta.partial_json
              };
            }
          }
          break;

        case 'content_block_stop': {
          // Two block-finalisation paths run through here. Thinking blocks
          // surface their accumulated signature so the agent can store it
          // on the assistant message it builds. Tool_use blocks finalise
          // their JSON input.
          const thinkingSlot = thinkingByIndex.get(event.index);
          if (thinkingSlot) {
            if (thinkingSlot.signature) {
              yield { type: 'thinking-signature', signature: thinkingSlot.signature };
            }
            thinkingByIndex.delete(event.index);
            break;
          }
          const blockId = (blockIdByIndex.get(event.index) ?? null);
          if (blockId) {
            const raw = partialInputs.get(blockId) ?? '';
            // One decision for every provider. This path used to collapse
            // every failure into `__invalidJson`, which told a model whose
            // turn was cut at the output cap that it had written bad JSON.
            yield { type: 'tool-use-stop', id: blockId, finalInput: parseToolArgs(raw) };
            partialInputs.delete(blockId);
          }
          break;
        }

        case 'message_delta':
          // Final usage info arrives here. Emitted unconditionally: this is the
          // only message-stop on the Anthropic path, and gating it on usage
          // meant a delta without it would end the stream with no terminal
          // chunk — the agent would fall back to a default stop reason.
          yield {
            type: 'message-stop',
            stopReason: mapStopReason(event.delta.stop_reason),
            usage: {
              // Anthropic reports the prompt count once, on `message_start`.
              // This used to say 0 and rely on the agent's `> 0` guard to
              // ignore it; that guard was a workaround for OpenAI-compatible
              // providers asserting zero when no usage arrived, and it went
              // when they stopped. Absent now means nobody said, so a literal
              // 0 here would overwrite the real count and audit every
              // Anthropic turn as free.
              ...(event.usage?.output_tokens !== undefined
                ? { outputTokens: event.usage.output_tokens }
                : {})
            }
          };
          break;

        case 'message_stop':
          // No-op — message_delta already produced our terminator.
          break;

        default:
          // Ignore other event types (ping, etc.).
          break;
      }
    }
  }

  async validateKey(apiKey: string): Promise<{ valid: boolean; error?: string }> {
    try {
      const res = await fetch('https://api.anthropic.com/v1/models', {
        signal: probeSignal(),
        headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
      });
      if (res.ok) return { valid: true };
      if (res.status === 401 || res.status === 403) return { valid: false, error: 'Invalid API key' };
      return { valid: false, error: `Anthropic returned HTTP ${res.status}` };
    } catch (e) {
      return { valid: false, error: e instanceof Error ? e.message : 'Network error' };
    }
  }

  async fetchAvailableModels(apiKey: string): Promise<ModelMetadata[]> {
    try {
      const client = new Anthropic({ apiKey, fetch: nativeFetch });
      const res = await client.models.list({ limit: 100 });
      const known = new Map(MODELS.map((m) => [m.id, m]));
      const live: ModelMetadata[] = [];
      for (const m of res.data) {
        const meta = known.get(m.id);
        if (meta) {
          live.push(meta);
        } else {
          // A release we haven't hand-tuned yet — surface it so the picker
          // shows new models, with conservative defaults (cost unknown → 0).
          live.push({
            id: m.id,
            displayName: m.display_name ?? m.id,
            contextWindow: 200_000,
            inputCostPerMTok: 0,
            outputCostPerMTok: 0,
            cacheHitDiscount: 0.1,
            supportsFunctionCalling: true,
            supportsParallelToolUse: true,
            supportsStreaming: true,
            supportsExtendedThinking: /opus|sonnet/i.test(m.id),
          });
        }
      }
      return live.length > 0 ? live : MODELS;
    } catch {
      return MODELS;
    }
  }
}

/**
 * Put the moving cache breakpoint on the last cacheable block of the last
 * message. toAnthropic() built these objects fresh, so mutating is safe.
 * Thinking blocks can't carry cache_control — walk back to the nearest
 * text / tool_result / tool_use / image block (in a valid request the last
 * message is a user frame, so one always exists).
 */
export function markConversationCacheBreakpoint(messages: Anthropic.MessageParam[]): void {
  const last = messages[messages.length - 1];
  if (!last) return;
  if (typeof last.content === 'string') {
    if (!last.content) return;
    last.content = [
      { type: 'text', text: last.content, cache_control: { type: 'ephemeral' } }
    ];
    return;
  }
  for (let i = last.content.length - 1; i >= 0; i--) {
    const b = last.content[i] as { type: string; text?: string; cache_control?: unknown };
    if (b.type === 'thinking' || b.type === 'redacted_thinking') continue;
    if (b.type === 'text' && !b.text) continue;
    b.cache_control = { type: 'ephemeral' };
    return;
  }
}

export function toAnthropic(m: Message): Anthropic.MessageParam {
  if (m.role === 'system') {
    throw new Error('System messages should be passed via StreamRequest.system, not in messages.');
  }
  if (typeof m.content === 'string') {
    return { role: m.role, content: m.content };
  }
  // Drop thinking blocks that lack a signature — Anthropic validates the
  // signature cryptographically and rejects a thinking block with an empty
  // one. This happens when a thinking-capable turn streamed reasoning but the
  // signature_delta never arrived (stream hiccup, mid-session provider switch,
  // or thinking text replayed from a non-Anthropic provider).
  const blocks = m.content.filter(
    (b) => !(b.type === 'thinking' && !b.signature)
  );
  return {
    role: m.role,
    content: blocks.map(toAnthropicBlock)
  };
}

function toAnthropicBlock(b: ContentBlock): Anthropic.ContentBlockParam {
  switch (b.type) {
    case 'text':
      return { type: 'text', text: b.text };
    case 'thinking':
      // Anthropic validates the signature against its private key on every
      // replay; if we forge or empty it the API rejects the message. The
      // `signature ?? ''` fallback only fires for thinking blocks that
      // came from a non-Anthropic path (theoretically none today) — those
      // shouldn't be replayed to Anthropic anyway.
      return { type: 'thinking', thinking: b.text, signature: b.signature ?? '' };
    case 'tool_use':
      return { type: 'tool_use', id: b.id, name: b.name, input: b.input };
    case 'image':
      // Widened the same way the tool_result path widens its images: the
      // canonical media_type is any string, the SDK's is a narrow union.
      return { type: 'image', source: b.source } as unknown as Anthropic.ImageBlockParam;
    case 'tool_result':
      return {
        type: 'tool_result',
        tool_use_id: b.tool_use_id,
        // We widen the canonical image media_type (any string) to the
        // SDK's narrowed union via cast. Image attachments aren't
        // wired up until M2; the cast is safe today.
        content:
          typeof b.content === 'string'
            ? b.content
            : (b.content.map((c) =>
                c.type === 'text'
                  ? { type: 'text' as const, text: c.text }
                  : { type: 'image' as const, source: c.source }
              ) as unknown as Array<Anthropic.TextBlockParam | Anthropic.ImageBlockParam>),
        is_error: b.is_error
      };
  }
}

function toAnthropicChoice(c: ToolChoice): Anthropic.MessageCreateParams['tool_choice'] {
  switch (c.type) {
    case 'auto':
      return { type: 'auto' };
    case 'any':
      return { type: 'any' };
    case 'none':
      return { type: 'none' };
    case 'tool':
      return { type: 'tool', name: c.name };
  }
}

function mapStopReason(r: string | null): import('./types').StopReason {
  switch (r) {
    case 'end_turn':
      return 'end_turn';
    case 'tool_use':
      return 'tool_use';
    case 'max_tokens':
      return 'max_tokens';
    case 'stop_sequence':
      return 'stop_sequence';
    default:
      return 'end_turn';
  }
}

