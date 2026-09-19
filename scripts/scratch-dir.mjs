/**
 * Throwing away a scratch directory, without throwing away the run.
 *
 * The eval runner gives each task a temp directory, and the directory is the
 * only thing that was ever written to. Removing it looked like a one-liner in
 * a `finally` and was the most expensive line in the script: a directory the
 * OS will not release makes `fs.rmSync` throw, the throw escapes the task
 * loop, `main()` hands it to `die()`, and a sweep that may have cost an hour
 * of model calls exits 126 with no summary and no per-task lines. Every
 * result discarded because one directory would not go.
 *
 * Measured 2026-09-19, on the shape the CLI really leaves behind — a shell
 * whose grandchild is the long-lived one, cwd inside the scratch directory:
 *
 *   child.kill(), then remove:    THREW EPERM
 *   killTree(pid), then remove:   REMOVED
 *
 * So `killTree` is the fix for the CAUSE and this is the difference between
 * the cause coming back and it costing the run. A leftover directory in the
 * temp folder is a leftover directory; it is not a reason to lose the numbers.
 *
 * It lives in its own module for the reason `run-fold.mjs` does: inline in the
 * `finally` it had exactly one caller and no test, and mutation showed that —
 * a version that rethrew, which is the whole bug, walked straight through a
 * green suite.
 */
import fs from 'node:fs';

/** Attempts, and the pause between them, when the OS is still letting go.
 *  A kill is asynchronous — on Windows it is a spawned `taskkill` — so the
 *  handle goes a beat after the request, not with it. */
export const REMOVE_RETRIES = 5;
export const RETRY_DELAY_MS = 200;

/**
 * Remove `dir` and everything under it.
 *
 * @returns {{removed: boolean, code: string|null}} `code` is what the OS said
 *   when it would not go — the caller reports it, and carries on.
 */
export function discardScratch(dir) {
  try {
    fs.rmSync(dir, {
      recursive: true,
      force: true,
      maxRetries: REMOVE_RETRIES,
      retryDelay: RETRY_DELAY_MS,
    });
    return { removed: true, code: null };
  } catch (err) {
    return { removed: false, code: err?.code ?? err?.message ?? 'unknown' };
  }
}
