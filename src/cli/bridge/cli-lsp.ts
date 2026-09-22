import { loadMain } from './main-modules';

/**
 * The language server the CLI never had.
 *
 * `ToolContext.lsp` reaches exactly two tools, and both matter more in a
 * terminal than in the window:
 *
 *   `read_file`        appends the file's outline when the 500-line budget
 *                      cuts it — the shape of the other 1,700 lines for a few
 *                      hundred tokens instead of seventeen thousand.
 *   `replace_in_file`  runs `previewDiagnostics` before it proposes a diff,
 *                      so the errors an edit would INTRODUCE come back in the
 *                      tool result and the model fixes them on its next step.
 *
 * The desktop has three other ways to surface a type error — Monaco's
 * markers, the build watcher, the diagnostics panel — and `vellum task` has
 * none: it is one-shot, so nothing looks afterwards. `lsp` was set in exactly
 * one place (`main/index.ts`) and `src/cli` named `LspHost` nowhere except in
 * a comment claiming the deps were "stripped (no LSP, no MCP, no
 * persistence)" — two thirds of which had stopped being true.
 *
 * Nothing here re-implements the host. `LspHost` imports no electron and the
 * app ships `typescript` as a real dependency, so this is one composition:
 * load it, bind it to the root, hand it over, and stop it on the way out.
 */

/** What the two tools call. Held against the class by `bridge-shapes.test.ts`. */
export type LspHostLike = {
  start(workspaceRoot: string): Promise<void>;
  stop(): Promise<void>;
  isRunning(): boolean;
  outline(filePath: string, maxDepth?: number, content?: string): Promise<unknown[] | null>;
  previewDiagnostics(
    filePath: string,
    current: string,
    proposed: string,
    timeoutMs?: number
  ): Promise<unknown[] | null>;
};

/**
 * Build the host, or null when the module cannot be loaded at all.
 *
 * It is NOT started here: `start` spawns tsserver and throws outright on a
 * workspace with no reachable TypeScript (`tsserver not found — install
 * typescript in the project`), which must not take a Python session with it.
 * `bindLsp` is the one that runs it, and it never rejects.
 */
export async function createCliLsp(): Promise<LspHostLike | null> {
  try {
    const mod = await loadMain('lsp/lsp-host.ts');
    const LspHostClass = mod.LspHost as new () => LspHostLike;
    return new LspHostClass();
  } catch {
    return null;
  }
}

/**
 * Point the host at a root, in the background.
 *
 * A bind and a REBIND are the same act — `LspHost.start` is the only setter
 * for its root, so `/workspace` has to stop and start rather than call
 * `restart()`, which restarts onto the root the session began in. That is the
 * gap `/workspace` had for the rules, the hooks, the CLAUDE.md cascade and
 * the project's skills, and adding a subsystem without rebinding it is how it
 * happens again.
 *
 * The call sites `void` the result on purpose: awaiting would put a tsserver
 * boot in front of every `vellum task`, including the ones that never open a
 * file, and the honest failure while it is still coming up is already written
 * — both readers check `isRunning()` and answer null, which is "nobody
 * looked" rather than "nothing is wrong". It still RETURNS the promise,
 * because a caller that needs the server up has no other way to know and the
 * alternative is polling a clock.
 *
 * Serialised, and superseded binds are skipped. Two overlapping calls — a
 * `/workspace` typed twice, or a switch during the boot that the constructor
 * kicked off — otherwise interleave a stop and a start with no defined
 * winner: measured, a rebind issued while the first was still coming up left
 * the server on the FOLDER THE SESSION LEFT, answering `No Project` for every
 * file in the new one. The generation check is why the loser does no work at
 * all rather than starting a root it is about to stop.
 */
const bindings = new WeakMap<LspHostLike, { queue: Promise<void>; generation: number }>();

export function bindLsp(lsp: LspHostLike | null, root: string | null): Promise<void> {
  if (!lsp) return Promise.resolve();
  const state = bindings.get(lsp) ?? { queue: Promise.resolve(), generation: 0 };
  const mine = ++state.generation;
  bindings.set(lsp, state);
  state.queue = state.queue.then(async () => {
    if (mine !== state.generation) return;
    try {
      await lsp.stop();
    } catch {
      /* nothing was running */
    }
    if (!root || mine !== state.generation) return;
    try {
      await lsp.start(root);
    } catch {
      /* no TypeScript here — the two readers answer null, which is honest */
    }
  });
  return state.queue;
}

/**
 * Hand back the tsserver child and any LSP clients under it.
 *
 * AWAITED by both callers for the reason the shells and the session hooks
 * are: `process.exit(0)` follows, and on Windows that kills this process and
 * nothing below it — a spawned server with piped streams would go on holding
 * its handles with the command looking like it shut down cleanly.
 *
 * It is a bind to NOTHING rather than a bare `stop()`, and that is the whole
 * of it: the constructor's bind is in flight, so a short run — a `vellum
 * task` that refuses its prompt, a REPL closed on the welcome card — would
 * stop a server that had not started yet and then watch the queued `start`
 * spawn one behind it. Going through the same queue supersedes that bind
 * instead. `bindLsp` never rejects, so there is nothing here to catch.
 */
export async function stopLsp(lsp: LspHostLike | null): Promise<void> {
  await bindLsp(lsp, null);
}
