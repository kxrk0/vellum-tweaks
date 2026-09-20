/**
 * An app being killed is one event, not one per child process.
 *
 * Electron fires `child-process-gone` and `render-process-gone` for every
 * service it loses, so a process tree going down produces a row for each: the
 * network service, the audio service, each renderer, the GPU, video capture.
 * Measured on this machine's log, six of them inside twenty-seven
 * milliseconds, every one `exitCode: -1`:
 *
 *   01:19:11.067  renderer  render process gone: crashed
 *   01:19:11.073  main      Utility (crashed)  network.mojom.NetworkService
 *   01:19:11.074  renderer  render process gone: crashed
 *   01:19:11.080  renderer  render process gone: crashed
 *   01:19:11.088  main      GPU (crashed)
 *   01:19:11.094  main      Utility (crashed)  video_capture.mojom…
 *
 * `vellum doctor` ranks the crash log by count, so that read as the app's
 * dominant failure. It was a taskkill or a logoff. The seventh row in that
 * week — a lone GPU renderer with `exitCode: -36861`, nothing around it — is
 * the one real crash, and it sat underneath.
 *
 * Collapsed at READ time rather than suppressed at write time: the rows are
 * evidence, and "the app went down at 01:19 taking six services" is a fact
 * worth keeping. What it must not be is six facts.
 */

/** The fields this needs. Generic over the row so a caller's richer record —
 *  `CrashReport` carries an `id` — comes back unchanged rather than narrowed. */
export interface CrashRow {
  ts: number;
  source?: string;
  type?: string;
  message: string;
  stack?: string;
  context?: Record<string, unknown>;
}

/** Inside this, process deaths are one teardown. Chromium takes its children
 *  down in tens of milliseconds; a second is generous and still far below the
 *  gap between two unrelated crashes. */
const TEARDOWN_WINDOW_MS = 1000;

/** Fewer than this is a coincidence. Three services dying together is not. */
const TEARDOWN_MIN = 3;

/**
 * `-1` is what a child reports when the OS took it rather than when it
 * failed. A real Chromium crash carries its own code — the GPU renderer in
 * this log died with `-36861` — so the code is what separates them.
 */
export function isTeardownExit(context: Record<string, unknown> | undefined): boolean {
  if (!context) return false;
  return context['reason'] === 'crashed' && context['exitCode'] === -1;
}

const isProcessDeath = (r: CrashRow): boolean =>
  r.type === 'gpu-process' && isTeardownExit(r.context);

/** Fold each burst of simultaneous process deaths into one row. */
export function collapseTeardown<T extends CrashRow>(rows: readonly T[]): T[] {
  const out: T[] = [];
  let i = 0;
  while (i < rows.length) {
    const row = rows[i]!;
    if (!isProcessDeath(row)) {
      out.push(row);
      i++;
      continue;
    }
    let j = i;
    while (
      j + 1 < rows.length &&
      isProcessDeath(rows[j + 1]!) &&
      rows[j + 1]!.ts - row.ts <= TEARDOWN_WINDOW_MS
    ) {
      j++;
    }
    const n = j - i + 1;
    if (n < TEARDOWN_MIN) {
      for (let k = i; k <= j; k++) out.push(rows[k]!);
    } else {
      out.push({
        ...row,
        message: `the app shut down, taking ${n} services with it (teardown, not a crash)`,
      });
    }
    i = j + 1;
  }
  return out;
}

/**
 * One event that wrote 184 rows.
 *
 * `collapseTeardown` above makes this argument for process deaths: Electron
 * fires an event per service it loses, and a report ranked by count reads a
 * taskkill as the app’s dominant failure. The same thing happens one layer
 * up, at thirty times the scale, and nothing folded it.
 *
 * Measured on this machine’s packaged log — 200 rows spanning July to
 * September — 184 are `main rejection "Object has been destroyed"` and every
 * one carries the same timestamp second, 2026-07-06 04:30:46: a window
 * closing with queued broadcasts still in flight. One fact, stored as 184.
 * Folding the whole file takes it from 200 rows to 17, and what survives is
 * the content — the WebAssembly CSP rejections, which are spread over time
 * and so are NOT folded, and a `spawn bash.exe ENOENT`.
 *
 * What this does and does not change, checked rather than assumed. `vellum
 * doctor` already filters to seven days, so a burst from July was never in
 * its report and today’s output is unchanged by this. It matters for a burst
 * INSIDE the window — which is the one that just happened, and the only one
 * anybody can act on. The other half of the cost is at WRITE time and is left
 * alone on purpose: `MAX_REPORTS` is a ROW cap, so a burst like this arriving
 * today would evict 184 genuinely different crashes. Whether to count
 * repeats at write time instead of storing them is its own decision, and
 * suppressing evidence as it arrives is the opposite of what this module
 * argues for.
 *
 * The window is deliberately tight. A poller that throws every five seconds
 * is a RECURRING bug, and folding that would hide the thing worth seeing —
 * measured here, the 15 WebAssembly rows stay 15. A hundred rows inside one
 * second cannot be a hundred separate failures. Source and type are part of
 * the identity, because the same words from the renderer and from main are
 * two different bugs.
 */
export function collapseRepeats<T extends CrashRow>(rows: readonly T[]): T[] {
  const same = (a: CrashRow, b: CrashRow): boolean =>
    a.message === b.message && a.source === b.source && a.type === b.type;

  const out: T[] = [];
  let i = 0;
  while (i < rows.length) {
    const row = rows[i]!;
    let j = i;
    while (
      j + 1 < rows.length &&
      same(row, rows[j + 1]!) &&
      rows[j + 1]!.ts - row.ts <= TEARDOWN_WINDOW_MS
    ) {
      j++;
    }
    const n = j - i + 1;
    if (n < TEARDOWN_MIN) {
      for (let k = i; k <= j; k++) out.push(rows[k]!);
    } else {
      const span = rows[j]!.ts - row.ts;
      out.push({
        ...row,
        message: `${row.message} — ${n} times in ${span}ms (one burst, not ${n} crashes)`,
      });
    }
    i = j + 1;
  }
  return out;
}

/**
 * An error thrown against a module version that no longer exists.
 *
 * Vite serves each hot-replaced module at `?t=<epoch ms>`, so a stack carrying
 * one happened in a build that was superseded seconds later. The same log
 * holds 19 of these from one afternoon of live editing — `Plus is not
 * defined`, `ChevronRight is not defined`, `useCallback is not defined` — and
 * every import they name is present in the file today. They happened, and
 * nothing can be done with them.
 *
 * With the watcher errors handled, these are what rises to the top of the
 * report, and a health check whose leading item is unreproducible is one
 * nobody reads. A dev-server stack WITHOUT the timestamp is a different
 * matter: that module is still there, and the error can be reproduced.
 *
 * The timestamp alone is not enough to say so, and reading it that way
 * dismissed every renderer error in a file the developer was editing — which
 * is exactly where a new bug lives. Of the 23 timestamped rows in this
 * machine's log, 22 are the class above and the 23rd is
 * `TypeError: Cannot read properties of undefined (reading 'toLowerCase')` in
 * `SettingsLayout`: a real bug, swallowed, which survived unacted-on until an
 * unrelated commit deleted the line by accident. So the SHAPE decides with the
 * timestamp, and the shape is the argument's own: "every import they name is
 * present in the file today" is a property of a missing BINDING, not of
 * undefined data.
 */
const HMR_MODULE = /https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\/[^\s)]*\?t=\d{6,}/;

/** A binding that is missing at runtime and present in the file. */
const MISSING_BINDING = /\bis not defined\b/;

export function isDevReloadTransient(row: CrashRow): boolean {
  if (typeof row.stack !== 'string' || !HMR_MODULE.test(row.stack)) return false;
  // The message is the renderer's; the stack's first line carries the same
  // text when the reporter recorded only a stack.
  const said = `${row.message ?? ''} ${row.stack.split('\n')[0] ?? ''}`;
  return MISSING_BINDING.test(said);
}
