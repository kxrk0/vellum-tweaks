import type { Tool, ToolContext, ToolResult } from './types';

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
 *
 * `background` is the way to run one of those on purpose. Telling the model
 * to ask the user to start the dev server was the only advice available while
 * every run blocked, and it broke the one loop that needs a server most: the
 * design mode protocol says to screenshot a running app after every UI change.
 */

export const DEFAULT_TIMEOUT_MS = 2 * 60 * 1000;
export const MAX_TIMEOUT_MS = 10 * 60 * 1000;
const MIN_TIMEOUT_MS = 1000;

/** How long a background start waits for the process to print something. */
export const DEFAULT_SETTLE_MS = 5000;
export const MAX_SETTLE_MS = 60 * 1000;

/** Clamp a model-supplied timeout into [1s, 10min], defaulting to 2min. */
export function clampTimeoutMs(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_TIMEOUT_MS;
  return Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, Math.floor(n)));
}

/**
 * A command that reads from the keyboard never returns here: the PTY has no
 * user at it. Seen in a real chat — the model ran
 * `powershell -command "Read-Host -Prompt 'Devam etmeden önce …'"` to ask
 * the user a question, and sat in it until the 10-minute timeout. The refusal
 * names the way to ask.
 */
const KEYBOARD_PROMPTS: ReadonlyArray<[RegExp, string]> = [
  [/\bRead-Host\b/i, 'Read-Host'],
  [/\$host\.ui\.(?:prompt|readline)/i, '$host.UI.Prompt'],
  [/\bConsole\.ReadLine\b/i, 'Console.ReadLine'],
  [/(?:^|[;&|(]\s*)read\s+(?:-[a-z]+\s+)*-p\b/i, 'read -p'],
  [/(?:^|[\s;&|(])pause(?:\s|$)/i, 'pause'],
  [/\binput\s*\(/, 'input()'],
];

export function keyboardPromptIn(command: string): string | null {
  for (const [re, name] of KEYBOARD_PROMPTS) if (re.test(command)) return name;
  return null;
}

/** Clamp the background settle window into [1s, 60s], defaulting to 5s. */
export function clampSettleMs(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_SETTLE_MS;
  return Math.min(MAX_SETTLE_MS, Math.max(MIN_TIMEOUT_MS, Math.floor(n)));
}

type BackgroundAction = 'start' | 'output' | 'stop' | 'list';

const BACKGROUND_ACTIONS: readonly BackgroundAction[] = ['start', 'output', 'stop', 'list'];

/**
 * Where a command runs: the folder the call names, else the bound one. Never
 * the directory the app happened to be launched from — that fallback ran a
 * project-less chat's first `git status` inside the dev build's own
 * repository. With nothing bound the call is refused and says why; the agent
 * binds the chat's sandbox before any shell call, so this is the net under
 * that, not the path a turn takes.
 */
function commandCwd(input: Record<string, unknown>, ctx: ToolContext): string | null {
  return (input['cwd'] as string | undefined) || ctx.workspace.getRoot() || null;
}

const NO_FOLDER_REFUSAL: ToolResult = {
  content:
    'execute_command: no folder is bound to this chat, so there is nowhere safe to run the command. ' +
    'Open a project, or pass `cwd` with the folder it should run in.',
  isError: true,
  errorKind: 'refusal',
};

function isBackgroundAction(v: unknown): v is BackgroundAction {
  return typeof v === 'string' && (BACKGROUND_ACTIONS as readonly string[]).includes(v);
}

// A capability this host does not have — `types.ts` names that case as a
// refusal, not a fault. The tool is working; there is nothing here to work on.
const NO_BACKGROUND_SUPPORT =
  'Background commands are not available in this environment (no terminal that can stay alive). ' +
  'Run the command normally with a timeout_ms, or ask the user to start the long-lived process.';

async function runBackground(
  action: BackgroundAction,
  input: Record<string, unknown>,
  ctx: ToolContext
): Promise<ToolResult> {
  const term = ctx.terminal;
  if (!term.startBackground || !term.stopBackground || !term.listBackground || !term.backgroundTail) {
    return { content: NO_BACKGROUND_SUPPORT, isError: true, errorKind: 'refusal' };
  }

  if (action === 'list') {
    const running = term.listBackground();
    if (running.length === 0) {
      return { content: 'No background commands have been started this session.' };
    }
    return {
      content: running
        .map(
          (b) =>
            `${b.id}  ${b.running ? 'running' : 'exited'}  ${Math.round((Date.now() - b.startedAt) / 1000)}s  ${b.command}`
        )
        .join('\n'),
    };
  }

  if (action === 'output' || action === 'stop') {
    const id = input['session_id'];
    if (typeof id !== 'string' || !id.trim()) {
      return {
        content: `execute_command: background "${action}" needs the session_id returned by the "start" call. Use background: "list" to see them.`,
        isError: true,
      };
    }
    if (action === 'output') {
      const tail = term.backgroundTail(id.trim());
      if (tail === null) {
        return {
          content: `No background session ${id.trim()} — that id was never started, or it was stopped. Use background: "list" to see what is still running.`,
          isError: true,
        };
      }
      // A session that has exited still has output, and that output is the
      // reason it exited — but reading it without being told the process is
      // gone would leave the model screenshotting a URL nobody serves.
      const alive = term.listBackground().some((b) => b.id === id.trim() && b.running);
      if (!alive) {
        return {
          content:
            `Session ${id.trim()} has EXITED. Its final output:

${tail || '(no output)'}`,
          isError: true,
          // The read succeeded; the process being gone is the world
          // answering, the same fact the blocking path reports as an exit.
          errorKind: 'exit',
        };
      }
      return { content: tail || '(no output yet)' };
    }
    const { stopped, output, closed } = term.stopBackground(id.trim());
    // The answer has to be true when the model reads it. The call returns
    // once the kill has been REQUESTED — on Windows a spawned taskkill — and
    // measured, a real dev server held its port for another 130ms after
    // `stopped: true`. The move after stopping a server is usually to start
    // it again, which the batching rule puts in the same assistant message.
    await closed;
    return {
      content: stopped
        ? `Stopped ${id.trim()}.\n\n${output || '(no output)'}`
        : `Nothing to stop — ${id.trim()} was not a running background session.`,
    };
  }

  // start
  const command = String(input['command'] ?? '').trim();
  if (!command) {
    return { content: 'execute_command: "command" is required to start a background process.', isError: true };
  }
  const cwd = commandCwd(input, ctx);
  if (!cwd) return NO_FOLDER_REFUSAL;
  const settleMs = clampSettleMs(input['timeout_ms']);

  const { id, output, newUrls, running } = await term.startBackground(command, cwd, settleMs);

  if (!running) {
    // It exited inside the settle window — almost always a startup failure,
    // and the output is the reason. Report it as the error it is rather than
    // handing back a session id that no longer exists.
    return {
      content:
        `The command exited during startup instead of staying up.\n\n${output || '(no output)'}\n\n` +
        `Next: read the output above — a port already in use, a missing dependency, or a config error. Fix it and start again.`,
      isError: true,
      // A port already in use is not this tool failing. The blocking path
      // reports the identical fact as an exit.
      errorKind: 'exit',
    };
  }

  const urlLine = newUrls.length
    ? `\nServer URL: ${newUrls.join(', ')} — you can screenshot or navigate to it now.`
    : `\nNo local URL appeared in the first ${Math.round(settleMs / 1000)}s. If it needs longer, call background: "output" with this session_id to check again.`;

  return {
    content:
      `Started in the background. session_id: ${id}${urlLine}\n\n` +
      `${output || '(no output yet)'}\n\n` +
      `It keeps running. background: "output" reads more, background: "stop" ends it.`,
  };
}

/**
 * The model put the ACTION in `command`.
 *
 * Straight out of this machine's archive, 2026-09-19, twice in a row:
 *
 *   {"command":"stop","session_id":"f5aee49d…","reason":"Stopping the running game"}
 *   → /usr/bin/bash: line 1: stop: command not found   (exit 127)
 *
 * Two whole turns spent on it — the only difference between them was the
 * `reason` — and the background process was still running at the end. The
 * schema declares `background: start|output|stop|list` beside `command` and
 * the value landed in the wrong one: the same class `sanitizeModelOverride`
 * handles for `new_task`'s `model`, one level below `repairNearMissFields`,
 * which renames a KEY rather than reading a value.
 *
 * The discriminator is NOT the word. `session_id` is declared only for the
 * background actions and a normal shell run has no use for it, so a command
 * called `stop` arriving WITH one is not a shell command — the arguments
 * themselves say what was meant. A bare `{command: "stop"}` goes to the shell
 * untouched, because there the evidence is one word and nothing else, and
 * `stop` is a real program on some machines.
 */
export function misplacedBackgroundAction(
  input: Record<string, unknown>
): BackgroundAction | null {
  const explicit = input['background'];
  if (explicit !== undefined && explicit !== null && explicit !== '') return null;
  const cmd = typeof input['command'] === 'string' ? input['command'].trim() : '';
  if (!isBackgroundAction(cmd)) return null;
  const id = input['session_id'];
  if (typeof id !== 'string' || id.trim() === '') return null;
  return cmd;
}

export const executeCommandTool: Tool = {
  capability: 'execute',
  destructive: true,
  definition: {
    name: 'execute_command',
    // Timeout numbers live in timeout_ms, not here as well.
    description:
      'Run a shell command in the workspace root and return its combined output (capped at 256 KB). Blocks until the command exits. This is how you reach git, gh, npm, tsc, tests, and every other CLI — they have no dedicated tools. ' +
      'For a process that never exits on its own — a dev server, a watcher, `npm run dev`, `vite`, `tail -f` — set `background` instead of letting it burn the timeout. A blocking run that prints a local URL and keeps running is moved to the background for you and returns its session_id.',
    input_schema: {
      type: 'object',
      properties: {
        command: {
          type: 'string',
          description:
            'Full shell command, including args. Required for a normal run and for background "start"; leave it out for "output", "stop" and "list", which act on a session_id.',
        },
        reason: { type: 'string', description: 'One short sentence, in the language the user writes in, saying what this command is for. Shown as the label of the row: "Installing the test runner", "Running the suite to confirm the fix".' },
        cwd: {
          type: 'string',
          description: 'Optional working directory; defaults to workspace root.'
        },
        timeout_ms: {
          type: 'number',
          description:
            'Blocking runs: max run time before the process tree is killed (default 120000, max 600000 — raise it only for a slow install or build). With background "start": how long to wait for startup output (default 5000, max 60000).'
        },
        background: {
          type: 'string',
          enum: ['start', 'output', 'stop', 'list'],
          description:
            '"start" launches the command and returns as soon as it prints something, leaving it running — the result carries a session_id and any dev-server URL. "output" re-reads a session, "stop" kills it, "list" shows them. Omit for a normal blocking run.'
        },
        session_id: {
          type: 'string',
          description: 'The session_id from a background "start" — required by "output" and "stop".'
        }
      },
      // NOT ['command']: the presence check runs before execute(), and
      // background "stop" / "output" / "list" have no command to give — they
      // act on a session_id. Declaring it required rejected a correct call
      // with `Missing required field: "command"` and cost a turn to work
      // around (observed 2026-09-13: the model retried as `echo stop`). The
      // two paths that DO need one check for it themselves, with a message
      // that says which path it is for.
      required: []
    }
  },
  async execute(input, ctx) {
    const backgroundRaw = input['background'];
    if (backgroundRaw !== undefined && backgroundRaw !== null && backgroundRaw !== '') {
      if (!isBackgroundAction(backgroundRaw)) {
        return {
          content: `execute_command: background must be one of ${BACKGROUND_ACTIONS.join(', ')}.`,
          isError: true,
        };
      }
      return runBackground(backgroundRaw, input, ctx);
    }

    // The action arrived in `command` with the session_id beside it. See
    // `misplacedBackgroundAction`.
    const misplaced = misplacedBackgroundAction(input);
    if (misplaced) return runBackground(misplaced, input, ctx);

    const command = String(input['command'] ?? '').trim();
    if (!command) {
      return {
        content:
          'execute_command: "command" is required for a normal run. Pass the shell command, ' +
          'or use background: "list" / "output" / "stop" with a session_id.',
        isError: true,
      };
    }
    const prompt = keyboardPromptIn(command);
    if (prompt) {
      return {
        content:
          `execute_command: "${prompt}" waits for a keyboard, and there is nobody at this shell — ` +
          'the command would never return and the run would stall until the timeout. ' +
          'To ask the user something, call ask_followup_question.',
        isError: true,
        errorKind: 'refusal',
      };
    }
    const cwd = commandCwd(input, ctx);
    if (!cwd) return NO_FOLDER_REFUSAL;
    const timeoutMs = clampTimeoutMs(input['timeout_ms']);

    const { id, code, output, timedOut, detached, urls, signal, spawnError } = await ctx.terminal.run(command, cwd, {
      signal: ctx.signal,
      timeoutMs,
      onData: ctx.emitToolOutput,
      detachOnServe: true,
    });

    // A command is how the agent changes a tree without a write tool — a
    // checkout, an install, a generator, a rename. The workspace file list is
    // cached and nothing else would tell it.
    ctx.workspace.invalidateAllFilesCache();

    if (detached) {
      const urlLine = urls && urls.length > 0 ? `\nURL: ${urls.join(', ')}` : '';
      return {
        content:
          `The command is a server: it printed a local URL and is still running, so it was moved to the background. session_id: ${id}${urlLine}\n\n` +
          `${output || '(no output)'}\n\n` +
          `It keeps running. background: "output" reads more, background: "stop" ends it. Do not start it again.`,
      };
    }

    if (timedOut) {
      const secs = Math.round(timeoutMs / 1000);
      return {
        content:
          `Command did not finish within ${secs}s and was stopped (its process tree was killed).\n\n` +
          `${output || '(no output)'}\n\n` +
          `Next: if this is a long-lived process (a dev server, watcher, REPL — it keeps running and never exits on its own), re-run it with background: "start" instead. ` +
          `If it was a genuinely slow but finite command (a big install or build), re-run it with a larger timeout_ms (up to 600000).`,
        isError: true,
        errorKind: 'exit',
      };
    }
    if (code !== 0 && code !== null) {
      return {
        content:
          `Command exited with code ${code}.\n\n${output || '(no output)'}\n\n` +
          `Next: inspect the output above; fix the cause and retry, or call ask_followup_question if you need user input.`,
        isError: true,
        errorKind: 'exit',
      };
    }

    // No exit code at all. A timeout and a detached server are handled above;
    // what is left never completed, and the old guard (`code !== null`) let all
    // of it through as success — a build the OOM-killer took down read as a
    // build that passed, output simply stopping where the process died.
    if (code === null) {
      if (spawnError) {
        return {
          content:
            `The command could not be started: ${spawnError}.\n\n${output || '(no output)'}\n\n` +
            `Next: this is the SHELL failing to launch, not the command failing — check that the shell exists on this machine before retrying.`,
          isError: true,
          errorKind: 'exit',
        };
      }
      if (ctx.signal?.aborted) {
        return {
          content: `The command was stopped: the turn that ran it was stopped.\n\n${output || '(no output)'}`,
          isError: true,
          errorKind: 'exit',
        };
      }
      return {
        content:
          `Command was terminated without an exit code` +
          `${signal ? ` (signal ${signal})` : ''} — it did not run to completion.\n\n` +
          `${output || '(no output)'}\n\n` +
          `Next: the output above stops where the process died, so do not read it as a result. ` +
          `A kill with no status usually means the OS ended it (out of memory) or something outside this session did.`,
        isError: true,
        errorKind: 'exit',
      };
    }

    return { content: output || '(no output)' };
  }
};
