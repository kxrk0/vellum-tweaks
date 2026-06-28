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
  | 'stop_sequence'
  | 'aborted';

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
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
  inputCostPerMTok: number;
  outputCostPerMTok: number;
  cacheHitDiscount?: number;
  supportsFunctionCalling: boolean;
  supportsParallelToolUse: boolean;
  supportsStreaming: boolean;
  supportsExtendedThinking?: boolean;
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
}
