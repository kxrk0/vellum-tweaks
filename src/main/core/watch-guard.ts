import { logger } from './logger';

/**
 * A file watcher that loses its ground must not take the main process with it.
 *
 * An unlistened `error` on an EventEmitter throws, and every chokidar watcher
 * in main had no listener: the CLAUDE.md cascade, the diff overlay's external
 * change guard, the architecture config, the dependency graph, the
 * package.json reload. Seven watchers, none guarded.
 *
 * Measured by `vellum doctor` against this machine's crash log — 200 crashes
 * in seven days, 167 of them one line:
 *
 *   {"source":"main","type":"uncaught",
 *    "message":"EPERM: operation not permitted, watch",
 *    "stack":"Error: EPERM …\n    at FSWatcher._handle.onchange"}
 *
 * On Windows, deleting a watched directory is enough — a per-session sandbox
 * being cleaned up, or a repository closed while the app holds it open.
 *
 * Losing a watcher is not a crash. It is a watcher with nothing to watch, and
 * every feature behind one degrades to "you will see this on the next read"
 * rather than to a dead window. It is logged at warn because it IS worth
 * seeing — a watcher that dies silently is how a stale cache becomes folklore.
 */

/** Marked on a guarded watcher so wrapping one twice adds one handler. */
const GUARDED = Symbol.for('vellum.watcher.guarded');

type MaybeEmitter = { on?: (event: string, fn: (err: unknown) => void) => unknown } | undefined;

export function watcherFailure(label: string, err: unknown): string {
  const said = err instanceof Error ? err.message : String(err);
  return `[watch] no longer watching ${label}: ${said}. The feature behind it falls back to reading on demand.`;
}

export function guardWatcher<T extends MaybeEmitter>(watcher: T, label: string): T {
  if (!watcher || typeof watcher.on !== 'function') return watcher;
  const marked = watcher as unknown as Record<symbol, boolean>;
  if (marked[GUARDED]) return watcher;
  marked[GUARDED] = true;
  watcher.on('error', (err: unknown) => logger.warn(watcherFailure(label, err)));
  return watcher;
}

/**
 * The same rule, one API over: a child process whose `error` nobody hears.
 *
 * The packaged app's only crash in a week was this —
 * `spawn C:\Program Files\Git\bin\bash.exe ENOENT`,
 * with `onErrorNT` in the stack, which is Node delivering an `error` event to
 * nobody. Auditing every spawn in main found two: both language servers listen
 * for `exit` and not for `error`, so a configured `pyright` that is not
 * installed takes the main process instead of the feature.
 *
 * A tool that will not start is not a crash. It is a tool that is not there,
 * and everything behind it — hover, definition, the edit-time diagnostics —
 * already has a path for that.
 */
export function childFailure(label: string, err: unknown): string {
  const said = err instanceof Error ? err.message : String(err);
  return `[spawn] ${label} could not start: ${said}. The feature behind it is unavailable this session.`;
}

export function guardChild<T extends MaybeEmitter>(child: T, label: string): T {
  if (!child || typeof child.on !== 'function') return child;
  guardPipes(child, label);
  const marked = child as unknown as Record<symbol, boolean>;
  if (marked[GUARDED]) return child;
  marked[GUARDED] = true;
  child.on('error', (err: unknown) => logger.warn(childFailure(label, err)));
  return child;
}

/**
 * The third member of the family: a pipe, not the process that owns it.
 *
 * This machine's crash log again, `type: "uncaught"`:
 *
 *   {"message":"write EPIPE",
 *    "stack":"Error: write EPIPE
    at afterWriteDispatched …

 *             at Socket._writeGeneric (node:net:1026:11)"}
 *
 * Every stdin write in main guards on `proc?.stdin` first, and existence is
 * not writability. A child's death is observed ASYNCHRONOUSLY — `exit` arrives
 * a tick after the process is gone — so between those two moments `proc` is
 * non-null, `stdin` is an object, and the write lands on a broken pipe. No
 * synchronous check can close that window, which is why the listener is the
 * fix and the `writable` check at the call sites is only the narrowing.
 *
 * Three writers: both language servers (JSON-RPC frames) and the hook runner,
 * whose `cp.exec` callback catches the CHILD's error and leaves its pipes
 * bare — a hook that exits before reading its payload is an ordinary hook.
 *
 * A pipe that breaks is not a crash. It is a message that did not arrive at a
 * process that is no longer there to read it.
 */
const PIPES = ['stdin', 'stdout', 'stderr'] as const;

export function pipeFailure(label: string, pipe: string, err: unknown): string {
  const said = err instanceof Error ? err.message : String(err);
  return `[spawn] ${label} ${pipe} broke: ${said}. The process is gone and what was being written to it did not arrive.`;
}

/**
 * Guard a child's stdio.
 *
 * Separate from {@link guardChild} because `cp.exec` already routes the
 * child's own `error` to its callback — that caller needs the pipes guarded
 * and nothing else.
 */
export function guardPipes<T extends MaybeEmitter>(child: T, label: string): T {
  if (!child) return child;
  const bag = child as unknown as Record<string, unknown>;
  for (const pipe of PIPES) {
    const stream = bag[pipe] as MaybeEmitter;
    if (!stream || typeof stream.on !== 'function') continue;
    const marked = stream as unknown as Record<symbol, boolean>;
    if (marked[GUARDED]) continue;
    marked[GUARDED] = true;
    stream.on('error', (err: unknown) => logger.warn(pipeFailure(label, pipe, err)));
  }
  return child;
}
