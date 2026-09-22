/**
 * Provider abstraction. The Anthropic message shape is canonical because
 * it is the richest (multi-block content with tool_use, tool_result, and
 * thinking). OpenAI / Gemini / OpenRouter / Groq / DeepSeek adapters
 * translate this shape down to their wire format on send and back up on
 * receive. The reverse direction (treating OpenAI as canonical) loses
 * fidelity — multi-block thinking and partial tool inputs don't survive
 * the round-trip.
 */

export type Role = 'system' | 'user' | 'assistant';

export type ContentBlock =
  | { type: 'text'; text: string }
  // Anthropic returns extended-thinking blocks with an opaque cryptographic
  // signature that the API expects to receive back unmodified when the
  // assistant message is replayed in a subsequent turn (during tool-use
  // chains in particular). Drop the signature and the API will reject the
  // call. We carry it through the canonical shape even though no other
  // provider emits one.
  | { type: 'thinking'; text: string; signature?: string }
  | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> }
  // An image the USER attached. It lived only inside a tool_result until
  // 2026-09-14, so a screenshot dragged into the composer was not
  // representable in the canonical shape at all: it crossed the IPC boundary
  // as a RichContentBlock, was cast to this union, and every translator then
  // ignored a member the type system had never told them about. Declaring it
  // here is what makes the compiler ask each provider what it does with one.
  | { type: 'image'; source: { type: 'base64'; media_type: string; data: string } }
  | {
      type: 'tool_result';
      tool_use_id: string;
      content: string | TextOrImage[];
      is_error?: boolean;
    };

export type TextOrImage =
  | { type: 'text'; text: string }
  | { type: 'image'; source: { type: 'base64'; media_type: string; data: string } };

export interface Message {
  role: Role;
  content: string | ContentBlock[];
}

export interface ToolDefinition {
  name: string;
  description: string;
  /** JSON Schema for the tool's input parameters. */
  input_schema: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
  };
}

export type ToolChoice =
  | { type: 'auto' }
  | { type: 'any' }
  | { type: 'none' }
  | { type: 'tool'; name: string };

export type StopReason =
  | 'end_turn'
  | 'tool_use'
  | 'max_tokens'
  /**
   * The model emitted a tool call and the PROVIDER dropped it for being
   * malformed. Nothing ran, and there is no call to hand back — so this is
   * neither a finished turn nor a tool turn, and calling it either one loses
   * the work. Gemini says `MALFORMED_FUNCTION_CALL`.
   */
  | 'malformed_tool_call'
  | 'stop_sequence'
  | 'aborted';

export interface TokenUsage {
  /**
   * Absent until the provider says. `include_usage` is set on every
   * OpenAI-compatible request, but the final usage chunk does not always
   * arrive — a route drops it, a proxy truncates, a local daemon answers
   * without one. Measured over 3,380 successful requests in this machine's
   * audit log, 235 have no input count; asserting 0 there told the spend
   * ledger the request was free and told the eval's medians a turn cost
   * nothing. Same rule as `cacheReadTokens` one line down, for the same
   * reason: a number nobody reported is not the number zero.
   */
  inputTokens?: number;
  outputTokens?: number;
  /**
   * How many of `inputTokens` came from cache — a SUBSET, never a number
   * beside it.
   *
   * The two conventions differ and this field used to carry whichever one
   * the adapter happened to meet. OpenAI-compatible providers report
   * `prompt_tokens` INCLUDING `prompt_tokens_details.cached_tokens`;
   * Anthropic reports `input_tokens` EXCLUDING both cache counters. Two
   * readers act on the relation and each was wrong for one of them:
   * `PulseAggregator` divides these to get `promptCacheRate`, which under
   * the disjoint reading is unbounded rather than a rate, and
   * `SpendManager` sums `inputTokens + outputTokens` against a token budget
   * and a price table, which under the disjoint reading cannot see a cached
   * token at all. Measured across this machine's three audit logs, 93.8M
   * cache-read tokens sit beside 120.5M counted.
   *
   * The subset reading wins because four of the five adapters already
   * produce it and because it is the only one under which the ratio means
   * anything. `anthropic.ts` folds its three counters into the total.
   */
  cacheReadTokens?: number;
  /** Of `inputTokens`, how many were WRITTEN to cache this turn. Anthropic
   *  only, and the expensive half — billed at 1.25x input where a read is
   *  0.1x — which is why it is reported rather than folded away. */
  cacheWriteTokens?: number;
}

export interface StreamRequest {
  model: string;
  system?: string;
  messages: Message[];
  tools?: ToolDefinition[];
  toolChoice?: ToolChoice;
  maxTokens?: number;
  temperature?: number;
  /**
   * Indices in the messages array AFTER which a cache breakpoint should
   * be inserted (Anthropic only). The provider adapter ignores this for
   * providers that don't support prompt caching.
   */
  cacheBreakpoints?: number[];
  /**
   * Opt in to Anthropic's 1M-token context window. When set, the Anthropic
   * adapter sends the `context-1m-2025-08-07` beta header for 1M-capable
   * Claude 4 models. Ignored by providers that don't support it.
   */
  beta1M?: boolean;
  /**
   * Reasoning effort — providers with a thinking/reasoning budget map it
   * (Anthropic: low disables extended thinking, medium 4k, high 12k budget
   * tokens). Providers without one ignore it.
   *
   * NOTHING SETS IT. The composer had a dial for it until 2026-07-05, when
   * the user asked for it to go (`91a6f887`) along with the token counter,
   * and that commit kept this field and the adapters on purpose: "reasoning
   * budgets stay on each provider's own default until per-model agreements
   * exist". So a reader finds a live mapping with no caller — deliberate,
   * not an oversight, and `agent.ts` says the same thing where a request is
   * built. `AppSettings.reasoningEffort`, the persistence half, did NOT
   * survive that decision and was removed 2026-09-21; wiring this again
   * means deciding where the value comes from, not restoring a field.
   */
  effort?: 'low' | 'medium' | 'high';
  signal?: AbortSignal;
}

export type StreamChunk =
  | { type: 'message-start'; usage?: Partial<TokenUsage> }
  | { type: 'text-delta'; text: string }
  | { type: 'thinking-delta'; text: string }
  /** Final signature for the just-closed thinking block. Anthropic only;
   *  emitted at content_block_stop when delta carried a signature. */
  | { type: 'thinking-signature'; signature: string }
  | { type: 'tool-use-start'; id: string; name: string }
  | { type: 'tool-input-delta'; id: string; partialJson: string }
  | { type: 'tool-use-stop'; id: string; finalInput: Record<string, unknown> }
  | { type: 'message-stop'; stopReason: StopReason; usage: TokenUsage };

export interface ModelMetadata {
  id: string;
  displayName: string;
  contextWindow: number;
  /** Max output tokens the model will emit in one turn. Lifts the OpenAI-compat
   *  default (4096) for models that support more — without it, long code
   *  writes truncate mid-file (finish_reason=length). Omit for models capped
   *  at the conservative default. */
  maxOutputTokens?: number;
  inputCostPerMTok: number;
  outputCostPerMTok: number;
  cacheHitDiscount?: number;
  supportsFunctionCalling: boolean;
  supportsParallelToolUse: boolean;
  supportsStreaming: boolean;
  supportsExtendedThinking?: boolean;
  /** Whether the model accepts image input. The seeing agent's screenshots
   *  ride to an OpenAI-compatible provider as a follow-up user message, and
   *  sending one to a text-only model is a 400 — so this is the flag that
   *  decides whether the agent can look at what it built. Undefined means
   *  "nobody said", which is treated as no. */
  supportsVision?: boolean;
  /** Whether this model is on a free tier or pricing-relevant. UI shows
   *  a "free" pill when true. */
  freeTier?: boolean;
}

export type ProviderId =
  | 'anthropic'
  | 'openai'
  | 'google'
  | 'openrouter'
  | 'groq'
  | 'deepseek'
  | 'ollama';

export interface Provider {
  readonly id: ProviderId;
  readonly displayName: string;
  /** Static catalog of supported models. UI uses this as a fallback
   *  when an API key isn't yet configured (we still want to show what
   *  the provider offers). Once a key lands, callers prefer
   *  `fetchAvailableModels` for live listings. */
  readonly models: ModelMetadata[];
  /**
   * Stream a completion. Throws on auth / rate-limit failures so the
   * agent core can surface them to the user. Caller iterates the async
   * iterable; abort is communicated via `request.signal`.
   */
  stream(request: StreamRequest, apiKey: string): AsyncIterable<StreamChunk>;
  /**
   * Optional live model fetch. Providers like OpenRouter expose
   * hundreds of models; the user's full catalogue may differ from
   * what we hard-coded in `models`. When implemented, the UI calls
   * this after a key is configured to populate a searchable list.
   */
  fetchAvailableModels?(apiKey: string): Promise<ModelMetadata[]>;
  /** What this provider knows about ONE model — the live list when a fetch has
   *  happened, else the static table. `models` alone answers for a provider
   *  whose catalogue is hand-written and says nothing for one whose ids only
   *  exist after enrichment, which is how a send decided vision from a row
   *  that did not describe the model in play. Absent → caller reads `models`. */
  metaFor?(modelId: string): ModelMetadata | undefined;
  /**
   * Whether a `thinking` block in history is SENT to this provider.
   *
   * Anthropic requires them preserved to continue a turn that used tools, so
   * they travel and are billed. Every other provider here drops them —
   * `buildOpenAiMessages` builds an assistant message from `text` blocks and
   * `tool_calls` and nothing else. The context estimate has to know, because
   * reasoning is 62% of what this app's transcripts hold and counting bytes
   * that are never sent compacts a window that was never full.
   *
   * Absent → treated as true. Over-counting compacts early; under-counting
   * overruns the model's real window and fails the request.
   */
  readonly sendsThinking?: boolean;
  /** Cheap auth probe — returns whether the key actually authenticates. Distinct
   *  from fetchAvailableModels, which falls back to a static list and so can't
   *  tell a bad key from a network blip. Absent → caller treats as unverifiable. */
  validateKey?(apiKey: string): Promise<{ valid: boolean; error?: string }>;
}
