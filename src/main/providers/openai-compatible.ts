import type { ReasoningEffort } from '@shared/reasoning-effort';
import OpenAI from 'openai';
import { probeSignal } from './probe';
import { nativeFetch } from './native-fetch';
import { parseToolArgs } from './json-repair';
import { getCatalog, enrichFromCatalog } from './model-catalog';
import { logger } from '../core/logger';
import type {
  Provider,
  StreamRequest,
  StreamChunk,
  ModelMetadata,
  ContentBlock,
  ToolChoice,
  StopReason,
  ProviderId
} from './types';

/**
 * OpenAI-compatible provider base.
 *
 * Most non-Anthropic providers expose an OpenAI Chat Completions
 * endpoint — same wire shape, different baseURL. Groq, DeepSeek, and
 * Google Gemini all ship native OpenAI-compatibility (Google's lives
 * at `generativelanguage.googleapis.com/v1beta/openai/`). OpenAI itself
 * obviously fits. OpenRouter is a multi-provider gateway that speaks
 * the same protocol.
 *
 * Rather than copy-pasting the streaming + translation code five
 * times, this class takes a config bag and produces a fully-featured
 * Provider implementation. Each concrete provider is just a one-line
 * `new OpenAICompatibleProvider({ ... })`.
 */

export interface OpenAICompatibleConfig {
  id: ProviderId;
  displayName: string;
  baseURL: string;
  /** Static catalogue used when the live fetch fails or hasn't run yet. */
  staticModels: ModelMetadata[];
  /** Optional HTTP headers added to every request (e.g. attribution
   *  headers OpenRouter requires). */
  defaultHeaders?: Record<string, string>;
  /** Optional override of the live-models endpoint. Defaults to
   *  `${baseURL}/models`. Set to `null` to disable live fetch. */
  modelsEndpoint?: string | null;
  /** Optional mapper for the live `/models` response. Defaults to a
   *  generic OpenAI-shape mapper that fills costs as 0 (we don't know
   *  pricing for arbitrary providers). Override to populate richer
   *  metadata when the provider exposes it (OpenRouter does). */
  mapModel?: (raw: unknown) => ModelMetadata | null;
  /** Optional client-side filter run after mapping. Used to hide
   *  models we know don't fit (image-only, embedding-only, etc.). */
  modelFilter?: (m: ModelMetadata) => boolean;
  /** Sort order for the live list. Defaults to "free first, tools
   *  first, then alpha by display name". */
  sortModels?: (a: ModelMetadata, b: ModelMetadata) => number;
  /** Send `parallel_tool_calls` with a tool request. Default true — some
   *  compatible servers require it to emit more than one call per turn.
   *  Google's shim does not document the field. */
  parallelToolCallsFlag?: boolean;
  /** The request field(s) this endpoint reads reasoning effort from. Absent:
   *  effort is not sent — an unknown field is a 400 on a strict server, so a
   *  provider names its field only once that field has been verified. */
  effortParam?: (effort: ReasoningEffort) => Record<string, unknown>;
}

export class OpenAICompatibleProvider implements Provider {
  readonly id: ProviderId;
  readonly displayName: string;
  readonly models: ModelMetadata[];

  /** What the last live fetch learned. `this.models` is the static table and
   *  stays that way — but a request needs the metadata for the model it is
   *  about to call, and for every provider whose /models endpoint answers
   *  with bare ids that metadata only exists after enrichment. Looking only
   *  at the static table is how max_tokens and vision were decided from a
   *  row that did not describe the model in play. */
  private liveModels = new Map<string, ModelMetadata>();

  /** A subclass that fetches its own catalogue publishes it here. Without
   *  this, an override left `availableModels()` reporting the static table
   *  forever — which is how the auto-titler kept choosing a Gemini id the
   *  key does not have (log, 2026-09-14). */
  protected rememberLiveModels(models: readonly ModelMetadata[]): void {
    this.liveModels = new Map(models.map((m) => [m.id, m]));
  }

  /** `buildOpenAiMessages` keeps `text` blocks and `tool_calls` and nothing
   *  else, so a `thinking` block in history is never sent from here. Every
   *  provider in this app but Anthropic extends this class, Google included. */
  readonly sendsThinking = false;

  get honoursEffort(): boolean {
    return this.cfg.effortParam !== undefined;
  }

  constructor(private readonly cfg: OpenAICompatibleConfig) {
    this.id = cfg.id;
    this.displayName = cfg.displayName;
    this.models = cfg.staticModels;
  }

  /** Metadata for one model: what the live list learned, else the static
   *  table, else nothing. */
  metaFor(modelId: string): ModelMetadata | undefined {
    return this.liveModels.get(modelId) ?? this.models.find((m) => m.id === modelId);
  }

  /**
   * The models this key can actually call.
   *
   * `this.models` is the static table — a floor, written here, and on a
   * provider that retires ids it is a list of things that may no longer
   * exist. Google's own account showed it: the live list held 2.5 and 3.x
   * only, while the static table still offered 2.0, so the auto-titler picked
   * a model the key had never heard of and every title failed with
   * `404 (no body)` (log, 2026-09-14). Anything CHOOSING a model — rather
   * than being told one — asks here.
   */
  availableModels(): ModelMetadata[] {
    return this.liveModels.size > 0 ? [...this.liveModels.values()] : this.models;
  }

  async fetchAvailableModels(apiKey: string): Promise<ModelMetadata[]> {
    if (this.cfg.modelsEndpoint === null) return this.cfg.staticModels;
    const url = this.cfg.modelsEndpoint ?? `${this.cfg.baseURL.replace(/\/$/, '')}/models`;
    try {
      const res = await fetch(url, {
        signal: probeSignal(),
        headers: {
          ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
          ...(this.cfg.defaultHeaders ?? {})
        }
      });
      if (!res.ok) return this.cfg.staticModels;
      const json = (await res.json()) as { data?: unknown[] };
      const raw = json.data ?? [];
      const mapper = this.cfg.mapModel ?? defaultMapModel;
      const filter = this.cfg.modelFilter ?? defaultFilter;
      const sort = this.cfg.sortModels ?? defaultSort;
      const mapped = raw
        .map(mapper)
        .filter((m): m is ModelMetadata => m !== null)
        .filter(filter);
      mapped.sort(sort);
      // Guard against accidentally returning an empty list — the user
      // ends up staring at "Loading models…" forever otherwise.
      if (mapped.length === 0) return this.cfg.staticModels;
      // The ids came from the provider; the facts about them come from the
      // catalogue, because this endpoint does not carry any. A model the
      // static table already describes keeps its hand-verified numbers, and
      // a model the catalogue has never heard of keeps whatever the mapper
      // gave it.
      const described = new Set(this.cfg.staticModels.map((m) => m.id));
      const enriched = enrichFromCatalog(mapped, await getCatalog(), this.cfg.id, described);
      this.liveModels = new Map(enriched.map((m) => [m.id, m]));
      return enriched;
    } catch {
      return this.cfg.staticModels;
    }
  }

  async validateKey(apiKey: string): Promise<{ valid: boolean; error?: string }> {
    if (this.cfg.modelsEndpoint === null) return { valid: true };
    const url = this.cfg.modelsEndpoint ?? `${this.cfg.baseURL.replace(/\/$/, '')}/models`;
    try {
      const res = await fetch(url, {
        signal: probeSignal(),
        headers: {
          ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
          ...(this.cfg.defaultHeaders ?? {}),
        },
      });
      if (res.ok) return { valid: true };
      if (res.status === 401 || res.status === 403) return { valid: false, error: 'Invalid API key' };
      return { valid: false, error: `Provider returned HTTP ${res.status}` };
    } catch (e) {
      return { valid: false, error: e instanceof Error ? e.message : 'Network error' };
    }
  }

  async *stream(req: StreamRequest, apiKey: string): AsyncIterable<StreamChunk> {
    const client = new OpenAI({
      apiKey,
      baseURL: this.cfg.baseURL,
      defaultHeaders: this.cfg.defaultHeaders,
      // Force the runtime's native fetch (undici). The SDK's Node shim uses
      // its bundled node-fetch@2, whose keep-alive/chunked handling breaks
      // under Electron 43's Node — every streamed response dies mid-flight
      // with ERR_STREAM_PREMATURE_CLOSE ("Premature close"). Native fetch
      // streams the same responses fine. Also routes SDK traffic through the
      // egress gate, which patches global fetch but not node-fetch.
      fetch: nativeFetch
    });

    const messages = buildOpenAiMessages(req, {
      vision: this.metaFor(req.model)?.supportsVision === true,
    });
    const tools = (req.tools ?? []).map((t) => ({
      type: 'function' as const,
      function: {
        name: t.name,
        description: t.description,
        parameters: t.input_schema
      }
    }));

    const stream = await client.chat.completions.create(
      {
        model: req.model,
        messages,
        ...(tools.length > 0
          ? {
              tools,
              tool_choice: toOpenAiChoice(req.toolChoice),
              // Multitask mode dispatches several `new_task` calls per turn —
              // explicitly opt in so the model emits them as parallel tool
              // calls instead of one-per-turn. OpenAI defaults true on newer
              // models but some compatible servers (Groq, DeepSeek, local
              // Ollama proxies) require the flag to be present. Google's
              // compatibility layer documents no such field, and an
              // undocumented field is a guess about someone else's parser.
              ...(this.cfg.parallelToolCallsFlag === false
                ? {}
                : { parallel_tool_calls: true }),
            }
          : {}),
        stream: true,
        // Vanilla OpenAI (and several compatible servers) only emit the final
        // usage chunk when this flag is set. Without it inputTokens/outputTokens
        // stay 0 and the spend manager + audit log undercount.
        stream_options: { include_usage: true },
        // Spread rather than assign: an unknown cap omits the field entirely
        // instead of sending an explicit null some strict servers reject.
        ...((cap) => (cap === undefined ? {} : { max_tokens: cap }))(
          resolveMaxTokens(req.maxTokens, this.metaFor(req.model))
        ),
        ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
        ...(req.effort && this.cfg.effortParam ? this.cfg.effortParam(req.effort) : {})
      },
      { signal: req.signal }
    );

    const partialArgs = new Map<number, { id: string; name: string; args: string }>();
    // Last tool-call index we saw — used when a continuation chunk omits
    // `index` (some non-OpenAI providers do this; without the fallback the
    // args land in a phantom tool call and parse as concatenated-JSON garbage).
    let lastToolIndex = 0;
    let stopReason: StopReason = 'end_turn';
    /** Did the provider ever say why it stopped? See the drain below. */
    let sawFinishReason = false;
    /** Did any visible text reach the caller? A cut stream is only worth
     *  continuing if there was something to cut. */
    let emittedText = false;
    // Undefined until a usage chunk arrives. These were 0, so a stream that
    // never reported told the audit log and the spend ledger that the request
    // was free — and the agent then had to guard the input with `> 0`, a
    // workaround for an assertion this makes unnecessary.
    let inputTokens: number | undefined;
    let outputTokens: number | undefined;
    // undefined = the provider said nothing about caching, which is a different
    // fact from a zero-token hit and the only one that explains a silent bill.
    let cacheReadTokens: number | undefined;
    let messageStarted = false;
    // Stateful splitter for `<think>…</think>` tags that arrive across
    // chunks. Groq's R1 Distill, some Gemini thinking models, and
    // various OSS models stream reasoning inside this convention rather
    // than via a separate field.
    const thinkSplit = createThinkTagSplitter();

    for await (const chunk of stream) {
      // Usage arrives on a choices-empty FINAL chunk when include_usage is set
      // (vanilla OpenAI, Groq, DeepSeek, …). Read it BEFORE the `!choice` guard
      // below — otherwise the guard `continue`s straight past the usage block and
      // inputTokens/outputTokens stay 0, zeroing spend tracking + the audit log
      // for every OpenAI-compatible provider.
      const usage = (
        chunk as {
          usage?: {
            prompt_tokens?: number;
            completion_tokens?: number;
            /** OpenAI's shape for the cached share of the prompt; OpenRouter
             *  and DeepSeek follow it. Absent means the provider did not say,
             *  which is NOT the same as zero — see the audit log's note. */
            prompt_tokens_details?: { cached_tokens?: number };
            /** DeepSeek's older top-level spelling. */
            prompt_cache_hit_tokens?: number;
          } | null;
        }
      ).usage;
      if (usage) {
        inputTokens = usage.prompt_tokens ?? inputTokens;
        outputTokens = usage.completion_tokens ?? outputTokens;
        const cached =
          usage.prompt_tokens_details?.cached_tokens ?? usage.prompt_cache_hit_tokens;
        if (typeof cached === 'number') cacheReadTokens = cached;
      }

      const choice = chunk.choices[0];
      if (!choice) continue;
      const delta = choice.delta as {
        content?: string;
        /** DeepSeek R1, some OpenRouter reasoning routes, Gemini's
         *  thinking variants when proxied through OpenAI-compat. */
        reasoning_content?: string;
        /** OpenRouter's normalised field name for the same thing. */
        reasoning?: string;
        tool_calls?: Array<{
          index?: number;
          id?: string;
          function?: { name?: string; arguments?: string };
        }>;
      };

      if (!messageStarted) {
        messageStarted = true;
        yield { type: 'message-start', usage: { inputTokens: 0 } };
      }

      // Reasoning fields surface chain-of-thought directly. Yield as
      // thinking so the UI's collapsible "Thought for Xs" block picks
      // it up rather than dumping it into the assistant body.
      const reasoningChunk = delta.reasoning_content ?? delta.reasoning;
      if (reasoningChunk) {
        yield { type: 'thinking-delta', text: reasoningChunk };
      }

      if (delta.content) {
        // Run the content through the <think> splitter — most chunks
        // are pass-through text, but Groq-style models emit reasoning
        // inside the tag so we re-route it to thinking-delta.
        for (const piece of thinkSplit.feed(delta.content)) {
          if (piece.type === 'text-delta' && piece.text) emittedText = true;
          yield piece;
        }
      }

      if (delta.tool_calls) {
        for (const tc of delta.tool_calls) {
          const idx = typeof tc.index === 'number' ? tc.index : lastToolIndex;
          lastToolIndex = idx;
          let entry = partialArgs.get(idx);
          if (!entry) {
            const id = tc.id ?? `call_${idx}_${Date.now()}`;
            const name = tc.function?.name ?? '';
            entry = { id, name, args: '' };
            partialArgs.set(idx, entry);
            yield { type: 'tool-use-start', id, name };
          } else if (tc.function?.name && !entry.name) {
            entry.name = tc.function.name;
          }
          if (tc.function?.arguments) {
            entry.args += tc.function.arguments;
            yield {
              type: 'tool-input-delta',
              id: entry.id,
              partialJson: tc.function.arguments
            };
          }
        }
      }

      if (choice.finish_reason) {
        stopReason = mapStopReason(choice.finish_reason);
        sawFinishReason = true;
      }
    }

    // Drain any remainder held in the <think> splitter — usually empty,
    // but if the model finishes mid-tag we don't want to silently drop
    // characters.
    for (const piece of thinkSplit.flush()) {
      yield piece;
    }

    // A stream that never named a reason has to be read from what it DID.
    //
    // Tool calls first, and this order is the whole rule: a silent stream that
    // called a tool is a tool turn, and calling it a cut answer meant the call
    // was never executed — the row appeared in the transcript, the turn ended,
    // and nothing had happened (user screenshot 2026-09-14: one `list_files`
    // row and a dead turn). Only with nothing pending does text-then-silence
    // mean the answer was cut, which puts it on the continuation ladder.
    if (!sawFinishReason && stopReason === 'end_turn') {
      if (partialArgs.size > 0) {
        stopReason = 'tool_use';
      } else if (emittedText) {
        logger.warn('Stream ended with no finish_reason — treating it as a cut answer.');
        stopReason = 'max_tokens';
      }
    }

    for (const [, entry] of partialArgs) {
      // Weaker OSS models emit almost-JSON (fenced, trailing commas,
      // truncated) — cheap validated repairs beat a guaranteed tool failure
      // plus a retry round-trip. The decision is shared with `anthropic.ts`,
      // which had none of it.
      yield { type: 'tool-use-stop', id: entry.id, finalInput: parseToolArgs(entry.args) };
    }

    yield {
      type: 'message-stop',
      stopReason,
      usage: {
        ...(inputTokens !== undefined ? { inputTokens } : {}),
        ...(outputTokens !== undefined ? { outputTokens } : {}),
        ...(cacheReadTokens !== undefined ? { cacheReadTokens } : {}),
      }
    };
  }
}

/**
 * Streaming `<think>…</think>` splitter.
 *
 * Some providers wrap chain-of-thought in literal `<think>` tags
 * inside the regular content stream. Groq's R1 Distill is the
 * canonical example; several OSS models follow the same convention.
 * The challenge: tags can split across stream chunks (`"<thi"` then
 * `"nk>"`), so a naive `string.includes` fails. We withhold exactly the
 * tail that could still grow into a tag, emit everything before it, and
 * re-test when more bytes arrive.
 */

/**
 * Length of the longest suffix of `s` that is a proper prefix of `tag` — the
 * only part of the buffer that could still turn out to be a tag.
 *
 * This used to withhold a fixed eight bytes from every chunk, tag or not. The
 * held tail was only released when the stream ended, which is AFTER the tool
 * calls have been yielded — so a turn that acted mid-sentence had the last
 * few characters of its sentence emitted below its own tool card. Ordinary
 * prose contains no `<`, so the answer here is almost always zero and the
 * text now leaves whole and in order.
 */
export function danglingPrefix(s: string, tag: string): number {
  const max = Math.min(s.length, tag.length - 1);
  for (let n = max; n > 0; n--) {
    if (s.endsWith(tag.slice(0, n))) return n;
  }
  return 0;
}
export function createThinkTagSplitter(): {
  feed: (s: string) => StreamChunk[];
  flush: () => StreamChunk[];
} {
  const OPEN = '<think>';
  const CLOSE = '</think>';
  let buffer = '';
  let inThinking = false;

  const drain = (final: boolean): StreamChunk[] => {
    const out: StreamChunk[] = [];
    while (buffer.length > 0) {
      if (inThinking) {
        const idx = buffer.indexOf(CLOSE);
        if (idx === -1) {
          // No closing tag yet. Hold back only a genuine partial tag.
          const safe = final ? buffer.length : buffer.length - danglingPrefix(buffer, CLOSE);
          if (safe > 0) {
            out.push({ type: 'thinking-delta', text: buffer.slice(0, safe) });
            buffer = buffer.slice(safe);
          }
          return out;
        }
        if (idx > 0) {
          out.push({ type: 'thinking-delta', text: buffer.slice(0, idx) });
        }
        buffer = buffer.slice(idx + CLOSE.length);
        inThinking = false;
      } else {
        const idx = buffer.indexOf(OPEN);
        if (idx === -1) {
          const safe = final ? buffer.length : buffer.length - danglingPrefix(buffer, OPEN);
          if (safe > 0) {
            out.push({ type: 'text-delta', text: buffer.slice(0, safe) });
            buffer = buffer.slice(safe);
          }
          return out;
        }
        if (idx > 0) {
          out.push({ type: 'text-delta', text: buffer.slice(0, idx) });
        }
        buffer = buffer.slice(idx + OPEN.length);
        inThinking = true;
      }
    }
    return out;
  };

  return {
    feed(s: string): StreamChunk[] {
      buffer += s;
      return drain(false);
    },
    flush(): StreamChunk[] {
      return drain(true);
    }
  };
}

/* === Helpers shared between every OpenAI-compatible provider ======== */

/**
 * Output-token budget for a turn. An explicit request wins; otherwise the
 * model's declared cap; otherwise UNDEFINED — the field is omitted and the
 * provider applies the model's own maximum.
 *
 * It used to fall back to 4096, which is a guess dressed as a safe default.
 * Every model whose catalog entry lacked `maxOutputTokens` — gpt-4o, gpt-4.1,
 * several OpenRouter slots — got clamped to 4096 regardless of what it could
 * actually produce, and a long file write truncated mid-line for no reason
 * the log explained. Omitting the field asks the provider what it supports
 * instead of asserting a number we do not know; `max_tokens` is optional in
 * the OpenAI schema precisely for this.
 */
export function resolveMaxTokens(
  reqMaxTokens: number | undefined,
  meta: ModelMetadata | undefined
): number | undefined {
  return reqMaxTokens ?? meta?.maxOutputTokens;
}

/**
 * `opts.vision` — whether the model in play accepts image input.
 *
 * The Chat Completions schema has no place for an image inside a
 * `role: "tool"` message, so the seeing agent's screenshots used to be
 * filtered out here and the tool text ("The screenshot is attached — inspect
 * it before claiming the page looks right") went to the model alone. Five of
 * the seven providers run through this translator, so on most of them the
 * design loop was reading a caption and calling it a look.
 *
 * A vision model gets the images as a follow-up `role: "user"` message — the
 * shape OpenAI's own guidance uses for exactly this. A text-only model still
 * cannot be sent them, but it is now TOLD they were dropped instead of being
 * invited to judge a picture it never received.
 */
export function buildOpenAiMessages(
  req: StreamRequest,
  opts: { vision?: boolean } = {}
): OpenAI.ChatCompletionMessageParam[] {
  const out: OpenAI.ChatCompletionMessageParam[] = [];
  if (req.system) out.push({ role: 'system', content: req.system });
  for (const m of req.messages) {
    if (typeof m.content === 'string') {
      out.push({ role: m.role as 'user' | 'assistant', content: m.content });
      continue;
    }
    if (m.role === 'assistant') {
      const text = (m.content as ContentBlock[])
        .filter((b) => b.type === 'text')
        .map((b) => (b as { type: 'text'; text: string }).text)
        .join('');
      const toolUses = (m.content as ContentBlock[]).filter(
        (b) => b.type === 'tool_use'
      ) as Array<{
        type: 'tool_use';
        id: string;
        name: string;
        input: Record<string, unknown>;
      }>;
      // An assistant message with null content AND no tool_calls is rejected
      // by OpenAI. This happens when a turn produced only a thinking block
      // (dropped here) — coerce to empty string in that case. When there ARE
      // tool_calls, null content is valid.
      out.push({
        role: 'assistant',
        content: toolUses.length > 0 ? text || null : text || '',
        ...(toolUses.length > 0
          ? {
              tool_calls: toolUses.map((tu) => ({
                id: tu.id,
                type: 'function' as const,
                function: { name: tu.name, arguments: JSON.stringify(tu.input) }
              }))
            }
          : {})
      } as OpenAI.ChatCompletionMessageParam);
    } else {
      const blocks = m.content as ContentBlock[];
      const toolResults = blocks.filter((b) => b.type === 'tool_result') as Array<{
        type: 'tool_result';
        tool_use_id: string;
        content:
          | string
          | Array<
              | { type: 'text'; text: string }
              | { type: 'image'; source: { type: 'base64'; media_type: string; data: string } }
            >;
        is_error?: boolean;
      }>;
      const textBlocks = blocks.filter((b) => b.type === 'text') as Array<{
        type: 'text';
        text: string;
      }>;
      // Images ride AFTER every tool message in this frame: a tool result
      // must directly follow its tool_call, so nothing may be interleaved.
      const pendingImages: Array<{ media_type: string; data: string }> = [];
      for (const tr of toolResults) {
        let content: string;
        if (typeof tr.content === 'string') {
          content = tr.content;
        } else {
          const texts: string[] = [];
          let imageCount = 0;
          for (const c of tr.content) {
            if (c.type === 'text') texts.push(c.text);
            else if (c.type === 'image') {
              imageCount++;
              if (opts.vision) pendingImages.push(c.source);
            }
          }
          content = texts.join('\n');
          if (imageCount > 0 && !opts.vision) {
            content +=
              `\n\n[${imageCount} image${imageCount > 1 ? 's' : ''} could not be sent: this model ` +
              `takes text only. You did NOT receive the screenshot — do not describe or judge it. ` +
              `Verify another way, or tell the user this model cannot see.]`;
          }
        }
        out.push({
          role: 'tool',
          tool_call_id: tr.tool_use_id,
          content
        } as OpenAI.ChatCompletionMessageParam);
      }
      if (pendingImages.length > 0) {
        out.push({
          role: 'user',
          content: [
            { type: 'text', text: 'Images returned by the tool call above:' },
            ...pendingImages.map((img) => ({
              type: 'image_url' as const,
              image_url: { url: `data:${img.media_type};base64,${img.data}` },
            })),
          ],
        } as OpenAI.ChatCompletionMessageParam);
      }
      // An image the USER attached. Only tool_result images were ever read
      // here, so a screenshot dragged into the composer was filtered out of
      // its own message and the model answered a prompt that referred to a
      // picture nobody had sent it — on five of the seven providers, which is
      // every one that speaks this dialect (user report 2026-09-14: "sen sana
      // gönderdiğim ssi göremedin dimi" — and it had not).
      const imageBlocks = blocks.filter((b) => b.type === 'image') as Array<{
        type: 'image';
        source: { type: 'base64'; media_type: string; data: string };
      }>;
      const userText = textBlocks.map((t) => t.text).join('\n');
      if (imageBlocks.length > 0 && opts.vision) {
        out.push({
          role: 'user',
          content: [
            ...(userText ? [{ type: 'text' as const, text: userText }] : []),
            ...imageBlocks.map((img) => ({
              type: 'image_url' as const,
              image_url: { url: `data:${img.source.media_type};base64,${img.source.data}` },
            })),
          ],
        } as OpenAI.ChatCompletionMessageParam);
      } else if (imageBlocks.length > 0) {
        // Said plainly, in the message itself: a model that is not told the
        // attachment was dropped will describe it from the prompt around it.
        const n = imageBlocks.length;
        out.push({
          role: 'user',
          content:
            `${userText}${userText ? '\n\n' : ''}[${n} image${n > 1 ? 's' : ''} the user attached ` +
            `could not be sent: this model takes text only. You did NOT receive ${n > 1 ? 'them' : 'it'} — ` +
            `do not describe or judge ${n > 1 ? 'them' : 'it'}. Say so, and ask for a description or ` +
            `a vision-capable model.]`,
        });
      } else if (textBlocks.length > 0) {
        out.push({ role: 'user', content: userText });
      }
    }
  }
  return out;
}

function toOpenAiChoice(c?: ToolChoice): OpenAI.ChatCompletionToolChoiceOption | undefined {
  if (!c) return undefined;
  switch (c.type) {
    case 'auto':
      return 'auto';
    case 'any':
      return 'required';
    case 'none':
      return 'none';
    case 'tool':
      return { type: 'function', function: { name: c.name } };
  }
}

/**
 * Why the stream stopped — normalised, because the wire does not agree with
 * itself.
 *
 * OpenAI writes `length`; Gemini's compat layer passes its native reasons
 * through, which are SCREAMING_SNAKE (`MAX_TOKENS`, `STOP`, `SAFETY`); others
 * hyphenate. The switch matched three exact lowercase strings and sent
 * everything else to `end_turn`, so a Gemini answer cut at the output limit
 * arrived as a turn that had finished — mid-sentence, with the continuation
 * ladder never firing (user screenshot 2026-09-14: a colour list that stops at
 * `#15110E`).
 *
 * An unmapped reason is logged rather than swallowed: the next provider to
 * invent a word for this should cost one log line, not a silent truncation.
 */
export function mapStopReason(r: string): StopReason {
  const key = r.trim().toLowerCase().replace(/[\s-]+/g, '_');
  // Matched on containment, not equality: the reason arrives bare from one
  // surface and compounded from another — this machine's log has
  // `function_call_filter: MALFORMED_FUNCTION_CALL`, which no exact case
  // would have caught, and it fell to the default and ended the turn.
  if (key.includes('malformed_function_call') || key.includes('malformed_tool_call')) {
    logger.warn(`Provider dropped a malformed tool call: ${r}`);
    return 'malformed_tool_call';
  }
  switch (key) {
    case 'stop':
    case 'end_turn':
    case 'complete':
    case 'completed':
      return 'end_turn';
    case 'tool_calls':
    case 'tool_use':
    case 'function_call':
      return 'tool_use';
    case 'length':
    case 'max_tokens':
    case 'model_length':
    case 'max_output_tokens':
      return 'max_tokens';
    // Gemini's own refusals. They are the END of the turn, but for a reason
    // the user has to be able to find — a blank answer with no explanation is
    // the worst version of this.
    case 'safety':
    case 'recitation':
    case 'prohibited_content':
    case 'blocklist':
    case 'spii':
    case 'content_filter':
      logger.warn(`Provider refused to finish the answer: ${r}`);
      return 'end_turn';
    default:
      logger.warn(`Unmapped finish_reason "${r}" — treated as end of turn.`);
      return 'end_turn';
  }
}

/**
 * Default mapper for the OpenAI-style `/models` response. The shape is
 * basically `{ id, object, created, owned_by }` with no pricing or
 * capability info, so we have to assume function-calling support and
 * fill costs as 0 (= "unknown / not free"). Concrete providers can
 * override by passing `mapModel`.
 */
function defaultMapModel(raw: unknown): ModelMetadata | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as { id?: string; context_length?: number; name?: string };
  if (!r.id) return null;
  return {
    id: r.id,
    displayName: r.name ?? r.id,
    contextWindow: r.context_length ?? 0,
    inputCostPerMTok: 0,
    outputCostPerMTok: 0,
    supportsFunctionCalling: true,
    supportsParallelToolUse: true,
    supportsStreaming: true
  };
}

/**
 * Default filter — drop models that look unusable for chat (embedding,
 * audio, image-only). Done by id heuristic since the OpenAI-style
 * payload doesn't tell us modality.
 */
function defaultFilter(m: ModelMetadata): boolean {
  const id = m.id.toLowerCase();
  if (id.includes('embedding') || id.includes('embed-')) return false;
  if (id.includes('whisper') || id.includes('tts-')) return false;
  if (id.includes('dall-e') || id.includes('image-')) return false;
  if (id.includes('moderation')) return false;
  return true;
}

function defaultSort(a: ModelMetadata, b: ModelMetadata): number {
  const aFree = a.freeTier ? 0 : 1;
  const bFree = b.freeTier ? 0 : 1;
  if (aFree !== bFree) return aFree - bFree;
  const aTools = a.supportsFunctionCalling ? 0 : 1;
  const bTools = b.supportsFunctionCalling ? 0 : 1;
  if (aTools !== bTools) return aTools - bTools;
  return a.displayName.localeCompare(b.displayName);
}
