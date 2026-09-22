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
  rebind(workspaceRoot: string | null): Promise<void>;
  onRebindError(fn: (stage: string, err: unknown) => void): void;
  isRunning(): boolean;
  tsserverPath(): string | null;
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
 * Point the host at a root, tolerating a host that was never built.
 *
 * The serialisation, the generation check and the non-rejecting contract all
 * live in `LspHost.rebind` — see `main/lsp/rebind.ts`. They belong there and
 * not here: the desktop needs exactly the same rule (`main/index.ts` used
 * `restart()`, which comes back on the root it was ALREADY on, so opening a
 * folder from the welcome screen started nothing at all), and two copies of
 * one rule is how only one of them ever gets fixed.
 *
 * What is left is the CLI's own half: `null` is a real answer here, because
 * `createCliLsp` returns one when the module cannot be loaded.
 *
 * The call sites `void` the result on purpose — awaiting would put a tsserver
 * boot in front of every `vellum task`, including the ones that never open a
 * file — and a caller that needs the server up awaits it instead of polling.
 */
export function bindLsp(lsp: LspHostLike | null, root: string | null): Promise<void> {
  return lsp ? lsp.rebind(root) : Promise.resolve();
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
 * instead. `rebind` never rejects, so there is nothing here to catch.
 */
export async function stopLsp(lsp: LspHostLike | null): Promise<void> {
  await bindLsp(lsp, null);
}
