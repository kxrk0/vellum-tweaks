/**
 * types — CLI-internal data shapes.
 *
 * Kept separate from `src/shared/types.ts` so the CLI doesn't accidentally
 * leak terminal concerns (Ink components, terminal state) into the IPC
 * contract surface.
 */

export type ProviderId =
  | 'anthropic'
  | 'openai'
  | 'google'
  | 'openrouter'
  | 'groq'
  | 'deepseek'
  | 'ollama';

export type ModeId = 'ask' | 'plan' | 'agent' | 'agent-yolo' | 'multitask';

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
}

export interface ChatOptions extends CliGlobalOptions {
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
