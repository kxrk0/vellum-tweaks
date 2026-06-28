import Anthropic from '@anthropic-ai/sdk';
import type {
  Provider,
  StreamRequest,
  StreamChunk,
  ModelMetadata,
  Message,
  ContentBlock,
  ToolDefinition,
  ToolChoice
} from './types';

/**
 * Anthropic provider — native function calling + prompt caching + streaming.
 *
 * Cache strategy: the system prompt and tool definitions are cached at the
 * boundary right after they're sent. On a multi-turn conversation that's
 * the bulk of the tokens; cache hits get ~10% of full input cost. We
 * cache the LAST cache_control breakpoint requested by the caller, but at
 * minimum we always cache the system prompt + tools combo since that's
 * static across the entire session.
 */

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

export class AnthropicProvider implements Provider {
  readonly id = 'anthropic' as const;
  readonly displayName = 'Anthropic';
  readonly models = MODELS;

  async *stream(req: StreamRequest, apiKey: string): AsyncIterable<StreamChunk> {
    const client = new Anthropic({ apiKey });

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

    // Decide if extended thinking is available for this model. We enable
    // it by default for thinking-capable models so users see the reasoning
    // surface without having to flip a setting. Budget is generous enough
    // for non-trivial steps (~30s of reasoning) but still well under our
    // 8k max_tokens cap. Anthropic requires temperature=1 when thinking
    // is on and forbids tool_choice='any' / 'tool' together with it.
    const meta = MODELS.find((m) => m.id === req.model);
    const useThinking = !!meta?.supportsExtendedThinking;
    const thinkingBudget = 4000;
    const maxTokens = Math.max(req.maxTokens ?? 8192, thinkingBudget + 2048);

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
      { signal: req.signal }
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
        case 'message_start':
          yield {
            type: 'message-start',
            usage: {
              inputTokens: event.message.usage.input_tokens,
              cacheReadTokens: event.message.usage.cache_read_input_tokens ?? 0,
              cacheWriteTokens: event.message.usage.cache_creation_input_tokens ?? 0
            }
          };
          break;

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
            let parsed: Record<string, unknown> = {};
            try {
              parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
            } catch {
              // Model produced malformed JSON — surface as empty object;
              // tool execution layer will reject it as invalid input.
              parsed = { __invalidJson: raw };
            }
            yield { type: 'tool-use-stop', id: blockId, finalInput: parsed };
            partialInputs.delete(blockId);
          }
          break;
        }

        case 'message_delta':
          // Final usage info arrives here.
          if (event.usage) {
            yield {
              type: 'message-stop',
              stopReason: mapStopReason(event.delta.stop_reason),
              usage: {
                inputTokens: 0, // already emitted at message_start
                outputTokens: event.usage.output_tokens
              }
            };
          }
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

