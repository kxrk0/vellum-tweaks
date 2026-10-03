/**
 * types — CLI-internal data shapes.
 *
 * Kept separate from `src/shared/types.ts` so the CLI doesn't accidentally
 * leak terminal concerns (Ink components, terminal state) into the IPC
 * contract surface.
 */

import type { ReasoningEffort } from '@shared/reasoning-effort';

export type ProviderId =
  | 'anthropic'
  | 'openai'
  | 'google'
  | 'openrouter'
  | 'groq'
  | 'deepseek'
  | 'ollama';

/**
 * The modes this host can actually run. A NARROWING of the product's
 * `ModeId` (`ask | agent | design`), not a second opinion about it: this
 * file used to declare `plan`, `agent-yolo` and `multitask`, none of which
 * exist in `MODES`, and `getMode` answers an unknown id with the DEFAULT —
 * so `/plan`, whose own description read "no writes, design discussion",
 * set the label to plan, persisted plan, and ran the agent in AGENT mode.
 *
 * `design` is left out on purpose and for the reason that removed
 * `search_code` here: its protocol is to screenshot after every UI change
 * and judge the result, and both `take_screenshot` and `browser` are in
 * `NON_CLI_TOOL_NAMES` because the rail's Browser tab is a renderer
 * webview. A mode made of tools this host strips is not offered.
 */
export type ModeId = 'ask' | 'agent' | 'debug';

/** The same ids at runtime — what a flag, a slash and a switch all
 *  validate against, so there is one list to keep true. */
export const CLI_MODE_IDS: readonly ModeId[] = ['ask', 'agent', 'debug'];

export interface CliGlobalOptions {
  /** Workspace root — default: cwd. */
  workspace: string;
  /** Provider id — required for any agent-invoking sub-command. */
  provider?: ProviderId;
  /** Model id — provider-specific. */
  model?: string;
  /** Agent mode — defaults per sub-command (task=ask). */
  mode?: ModeId;
  /** JSON-lines output instead of human-readable. */
  json?: boolean;
}

export interface TaskOptions extends CliGlobalOptions {
  /** The prompt. */
  task: string;
  /** `--effort`; wins over `reasoningEffort` in prefs for this one run. */
  effort?: ReasoningEffort;
}

/** What a runner bridge is built from — the global flags, nothing more. */
export type AgentBridgeOptions = CliGlobalOptions;

export interface ServeOptions extends CliGlobalOptions {
  port: number;
  /** `--trust`: add the served folder to the trust allowlist at start — the
   *  operator's answer to the question an unattended host cannot ask. */
  trust?: boolean;
}
