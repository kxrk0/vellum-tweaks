/**
 * Webview-side mirror of types from the extension host. These have to
 * stay in sync with src/core/modes.ts and src/providers/types.ts. We
 * keep them duplicated rather than importing because the webview has
 * no node_modules access to extension-host code.
 */

import type { ProviderErrorKind, ToolDisplay } from '@shared/types';

export type ModeId = 'ask' | 'agent' | 'design' | 'debug';

export type ProviderId =
  | 'anthropic'
  | 'openai'
  | 'google'
  | 'openrouter'
  | 'groq'
  | 'deepseek'
  | 'ollama';

export type AgentEvent =
  | { type: 'turn-started' }
  | { type: 'message-start' }
  | { type: 'text-delta'; text: string }
  /** Post-stream correction: replace an exact trailing segment of the turn's
   *  streamed text (leaked textual tool JSON) with `replace`. */
  | { type: 'text-replace-tail'; find: string; replace: string }
  | { type: 'thinking-delta'; text: string }
  | { type: 'tool-use-start'; id: string; name: string }
  | { type: 'tool-input-delta'; id: string; partialJson: string }
  | { type: 'tool-use-stop'; id: string; finalInput: Record<string, unknown> }
  | {
      type: 'tool-execute-start';
      id: string;
      name: string;
      input: Record<string, unknown>;
    }
  | {
      type: 'tool-execute-end';
      id: string;
      name: string;
      result: string;
      isError: boolean;
      /** See the same field on the shared AgentEvent. */
      errorKind?: 'fault' | 'refusal' | 'exit';
      /** Structured render payload — see ToolDisplay in @shared/types. */
      display?: ToolDisplay;
    }
  | { type: 'tool-output-chunk'; id: string; chunk: string }
  | { type: 'turn-end'; stopReason: string; final?: boolean }
  | { type: 'token-usage'; inputTokens: number; outputTokens: number; cacheReadTokens?: number }
  | { type: 'error'; message: string; errorKind?: ProviderErrorKind; provider?: string }
  | { type: 'aborted' }
  | { type: 'user-injected'; text: string }
  | { type: 'failover'; provider: string; providerName: string; model: string }
  /**
   * The harness made room in the context between two steps: `pruned` cleared
   * old tool output (no model call; `forgottenFiles` must be read again before
   * they are edited), `summarised` replaced older turns with a summary and kept
   * the last `keptTurns` word for word.
   */
  | { type: 'context-compacted'; kind: 'pruned' | 'summarised'; beforeTokens: number; afterTokens: number; keptTurns: number; forgottenFiles?: number };

// Agent mode is locked to 'agent' (GUI-first — full autonomy). The former
// mode catalogue (MODES/ModeMeta/ModeGroup) and its picker were removed; the
// `ModeId` union stays for the few places that still type a mode value.
