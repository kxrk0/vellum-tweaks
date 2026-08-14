/**
 * Webview-side mirror of types from the extension host. These have to
 * stay in sync with src/core/modes.ts and src/providers/types.ts. We
 * keep them duplicated rather than importing because the webview has
 * no node_modules access to extension-host code.
 */

import type { ToolDisplay } from '@shared/types';

export type ModeId =
  | 'ask'
  | 'plan'
  | 'debug'
  | 'multitask'
  | 'agent'
  | 'design'
  | 'architect'
  | 'reviewer'
  | 'tester'
  | 'investigator'
  | 'implementer'
  | 'slow'
  | 'story';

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
      /** Structured render payload — see ToolDisplay in @shared/types. */
      display?: ToolDisplay;
    }
  | { type: 'tool-output-chunk'; id: string; chunk: string }
  | { type: 'turn-end'; stopReason: string; final?: boolean }
  | { type: 'error'; message: string }
  | { type: 'aborted' }
  | { type: 'user-injected'; text: string; auto?: boolean }
  | { type: 'failover'; provider: string; providerName: string; model: string }
  /** End-of-turn auto-verify outcome — drives the worked-fold proof chips. */
  | { type: 'verify-results'; results: import('@shared/types').VerifyResult[] }
  | { type: 'self-review'; result: import('@shared/types').SelfReviewResult };

// Agent mode is locked to 'agent' (GUI-first — full autonomy). The former
// mode catalogue (MODES/ModeMeta/ModeGroup) and its picker were removed; the
// `ModeId` union stays for the few places that still type a mode value.
