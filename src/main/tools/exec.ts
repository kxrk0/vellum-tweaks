import type { Tool } from './types';

/**
 * execute_command — run a shell command via the PTY terminal manager so
 * its output is visible live in the renderer's terminal pane. Captures
 * the full output and returns it as the tool result. Output is capped at
 * 256 KB by the terminal manager; non-zero exit codes are flagged as
 * errors so the model can attempt recovery.
 *
 * A command that never exits on its own (a dev server, a file watcher,
 * `npx serve`, `npm run dev`, …) would otherwise block the agent loop
 * forever. Two guards prevent that: a per-call timeout (default 2 min,
 * the model can extend up to 10 min for known-long builds) after which
 * the process tree is killed and partial output is returned, AND a
 * force-resolve in TerminalManager.run() so the call always returns even
 * if the killed process never emits an exit event.
 */

export const DEFAULT_TIMEOUT_MS = 2 * 60 * 1000;
export const MAX_TIMEOUT_MS = 10 * 60 * 1000;
const MIN_TIMEOUT_MS = 1000;

/** Clamp a model-supplied timeout into [1s, 10min], defaulting to 2min. */
export function clampTimeoutMs(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_TIMEOUT_MS;
  return Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, Math.floor(n)));
}

export const executeCommandTool: Tool = {
  capability: 'execute',
  destructive: true,
  definition: {
    name: 'execute_command',
    // Timeout numbers live in timeout_ms, not here as well. What stays is the
    // one thing the model gets wrong and cannot recover from: starting a
    // process that never exits and losing the whole turn to the timeout.
    description:
      'Run a shell command in the workspace root and return its combined output (capped at 256 KB). Blocks until the command exits. This is how you reach git, gh, npm, tsc, tests, and every other CLI — they have no dedicated tools. ' +
      'Do NOT use it for a process that never exits on its own — a dev server, a watcher, `npm run dev`/`npm start`/`npx serve`/`vite`, `tail -f`. Those burn the whole timeout and return nothing. Ask the user to start them instead.',
    input_schema: {
      type: 'object',
      properties: {
        command: { type: 'string', description: 'Full shell command, including args.' },
        cwd: {
          type: 'string',
          description: 'Optional working directory; defaults to workspace root.'
        },
        timeout_ms: {
          type: 'number',
          description:
            'Max run time before the process tree is killed. Default 120000, max 600000 — raise it only for a slow install or build.'
        }
      },
      required: ['command']
    }
  },
  async execute(input, ctx) {
    const command = String(input['command']);
    const cwd =
      (input['cwd'] as string | undefined) ||
      ctx.workspace.getRoot() ||
      process.cwd();
    const timeoutMs = clampTimeoutMs(input['timeout_ms']);

    const { code, output, timedOut } = await ctx.terminal.run(command, cwd, {
      signal: ctx.signal,
      timeoutMs,
      onData: ctx.emitToolOutput,
    });

    if (timedOut) {
      const secs = Math.round(timeoutMs / 1000);
      return {
        content:
          `Command did not finish within ${secs}s and was stopped (its process tree was killed).\n\n` +
          `${output || '(no output)'}\n\n` +
          `Next: if this is a long-lived process (a dev server, watcher, REPL — it keeps running and never exits on its own), do NOT re-run it the same way — ask the user to start it. ` +
          `If it was a genuinely slow but finite command (a big install or build), re-run it with a larger timeout_ms (up to 600000).`,
        isError: true,
      };
    }
    if (code !== 0 && code !== null) {
      return {
        content:
          `Command exited with code ${code}.\n\n${output || '(no output)'}\n\n` +
          `Next: inspect the output above; fix the cause and retry, or call ask_followup_question if you need user input.`,
        isError: true,
      };
    }

    return { content: output || '(no output)' };
  }
};
