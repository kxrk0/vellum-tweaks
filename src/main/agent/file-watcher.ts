import * as path from 'node:path';
import { guardWatcher } from '../core/watch-guard';
import chokidar, { type FSWatcher } from 'chokidar';
import type { FileStateTracker } from './file-state-tracker';

/**
 * FileStateWatcher — watches the workspace root for on-disk changes to any
 * file the agent has previously read, and marks those paths stale in the
 * FileStateTracker so that the next read_file call can surface a targeted
 * "external change detected" warning instead of relying solely on a content
 * checksum diff at read time.
 *
 * Design constraints:
 *   - Only paths already in tracker.knownPaths() are ever marked; new files
 *     the agent hasn't read are silently ignored (no false positives).
 *   - Multiple rapid filesystem events for the same path are collapsed into a
 *     single markStale call (DEBOUNCE_MS = 150 ms) — editors like VS Code
 *     emit 3-5 events per save due to atomic-rename temp files.
 *   - `unlink` (deletion) is treated as a change: the agent's cached content
 *     is definitely stale if the file no longer exists.
 *   - Dotfiles, `.git/`, `node_modules/`, and `out/` are excluded from
 *     watching — they generate high-frequency noise and are never directly
 *     read by the agent through read_file.
 */

const DEBOUNCE_MS = 150;

export class FileStateWatcher {
  private watcher: FSWatcher | null = null;
  private readonly tracker: FileStateTracker;
  private debounceTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private changeListeners = new Set<(absPath: string) => void>();

  constructor(tracker: FileStateTracker) {
    this.tracker = tracker;
  }

  /**
   * Subscribe to on-disk changes for tracked paths. The callback receives the
   * normalised absolute path after debounce — same form used by the tracker.
   * Returns an unsubscribe function. Only fires for paths already in
   * `tracker.knownPaths()`.
   */
  onChange(cb: (absPath: string) => void): () => void {
    this.changeListeners.add(cb);
    return () => this.changeListeners.delete(cb);
  }

  /** Resolved by chokidar’s `ready`; null while nothing is watched. */
  private readyPromise: Promise<void> | null = null;
  private markReady: (() => void) | null = null;

  /**
   * Start (or restart) watching `workspaceRoot`. Safe to call multiple times —
   * an existing watcher is closed before the new one opens.
   */
  start(workspaceRoot: string): void {
    this.stop();

    this.readyPromise = new Promise<void>((resolve) => {
      this.markReady = resolve;
    });

    this.watcher = guardWatcher(
      chokidar.watch(workspaceRoot, {
      ignored: [
        /(^|[/\\])\../,     // dotfiles / dotdirs
        /node_modules/,
        /\.git[/\\]/,
        /[/\\]out[/\\]/,
        /[/\\]release[/\\]/,
      ],
      ignoreInitial: true,
      persistent: false,
      // Avoid EMFILE on large repos — only notify, don't accumulate all paths.
      awaitWriteFinish: { stabilityThreshold: 80, pollInterval: 50 },
    }),
      'external file changes'
    );

    const handle = (filePath: string): void => {
      // Normalise to the same absolute form the tracker stores (forward
      // slashes on POSIX, backslashes on Windows via path.normalize).
      const normalised = path.normalize(filePath);
      const known = this.tracker.knownPaths();
      // Quick set-membership check without allocating a Set every event.
      if (!known.includes(normalised)) return;

      // Debounce: clear any pending timer, then schedule a fresh one.
      const existing = this.debounceTimers.get(normalised);
      if (existing !== undefined) clearTimeout(existing);

      const timer = setTimeout(() => {
        this.debounceTimers.delete(normalised);
        this.tracker.markStale(normalised);
        for (const cb of this.changeListeners) {
          try { cb(normalised); } catch { /* listener errors must not break the watcher */ }
        }
      }, DEBOUNCE_MS);

      this.debounceTimers.set(normalised, timer);
    };

    this.watcher
      .on('change', handle)
      .on('unlink', handle)
      // 'add' covers the edge case where the agent read a file, it was
      // deleted, then recreated with different content before the next read.
      .on('add', handle)
      .on('ready', () => this.markReady?.());
  }

  /**
   * Resolves once chokidar has finished its initial scan and is watching.
   *
   * `start()` returns before that — it is chokidar's `ready` event that says
   * the guard is live, and a change made before it lands is not seen. Callers
   * that care used to sleep a guessed number of milliseconds instead, which
   * holds until the machine is busy: under a full parallel test suite the
   * scan outran a 120ms guess and the change went unobserved.
   *
   * Resolves immediately when nothing is being watched, so a caller never
   * waits on a watcher that was never started.
   */
  ready(): Promise<void> {
    return this.readyPromise ?? Promise.resolve();
  }

  /** Close the watcher and cancel all pending debounce timers. */
  stop(): void {
    this.readyPromise = null;
    this.markReady = null;
    for (const t of this.debounceTimers.values()) clearTimeout(t);
    this.debounceTimers.clear();

    if (this.watcher) {
      this.watcher.close().catch(() => undefined);
      this.watcher = null;
    }
  }

  /** Remove all onChange subscribers without closing the underlying watcher. */
  clearListeners(): void {
    this.changeListeners.clear();
  }

  /** Alias for stop() — matches the dispose() convention used elsewhere. */
  dispose(): void {
    this.stop();
  }
}
