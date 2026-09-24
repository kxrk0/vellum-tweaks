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
  /** Permission mode — defaults per sub-command (task=ask, chat=agent). */
  mode?: ModeId;
  /** JSON-lines output instead of human-readable. */
  json?: boolean;
  /** Suppress colors (also honors `NO_COLOR` env). */
  noColor?: boolean;
}

export interface TaskOptions extends CliGlobalOptions {
  /** Required for legacy `--task` path. */
  task: string;
  /** `--effort`; wins over `reasoningEffort` in prefs for this one run. */
  effort?: ReasoningEffort;
}

export interface ChatOptions extends CliGlobalOptions {
  /**
   * No human is at this session.
   *
   * `vellum serve` sets it; `vellum chat` does not. It attaches a
   * `PermissionEngine`, whose danger gate refuses a catastrophe-class
   * shell line outright when there is no approval surface to ask through.
   * An interactive session gets an engine when it gets a prompt to answer
   * with, not before — otherwise `rm -rf build` becomes unrunnable.
   */
  unattended?: boolean;
  /** Resume a saved chat by id-prefix. */
  resume?: string;
  /** Force a fresh chat, skipping last-active auto-resume. */
  newChat?: boolean;
}

export interface ServeOptions extends CliGlobalOptions {
  port: number;
}

export interface DoctorOptions {
  workspace: string;
}
