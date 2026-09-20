import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stripComments } from '../../shared/strip-comments';
import { isTeardownExit, collapseTeardown, collapseRepeats } from './teardown';

/**
 * Six crashes in twenty-seven milliseconds are one event.
 *
 * `vellum doctor` reads this log, and on this machine it counted seven process
 * crashes in seven days. Six of them landed together:
 *
 *   01:19:11.067  renderer  render process gone: crashed   exitCode -1
 *   01:19:11.073  main      Utility (crashed)  network.mojom.NetworkService
 *   01:19:11.074  renderer  render process gone: crashed   exitCode -1
 *   01:19:11.080  renderer  render process gone: crashed   exitCode -1
 *   01:19:11.088  main      GPU (crashed)
 *   01:19:11.094  main      Utility (crashed)  video_capture.mojom…
 *
 * Every child of the app dying at once with `exitCode: -1` is what a process
 * tree being killed looks like — a taskkill, a logoff, a machine going down.
 * Recording it as six crashes and ranking the report by count is how a health
 * check stops being read.
 *
 * The seventh, a day earlier, is a real one: a lone GPU renderer with
 * `exitCode: -36861`, nothing around it.
 */

const at = (ms: number, over: Record<string, unknown> = {}) => ({
  ts: 1789456751000 + ms,
  source: 'main',
  type: 'gpu-process',
  message: 'child process gone: Utility (crashed)',
  context: { reason: 'crashed', exitCode: -1, ...over },
});

describe('isTeardownExit', () => {
  it('knows the code a killed process tree reports', () => {
    expect(isTeardownExit({ reason: 'crashed', exitCode: -1 })).toBe(true);
  });

  it('does not claim a real crash code', () => {
    // The GPU renderer that died on its own, a day before and alone.
    expect(isTeardownExit({ reason: 'crashed', exitCode: -36861 })).toBe(false);
  });

  it('treats a clean exit as a clean exit', () => {
    expect(isTeardownExit({ reason: 'clean-exit', exitCode: 0 })).toBe(false);
  });

  it('says no when there is no context to judge', () => {
    expect(isTeardownExit(undefined)).toBe(false);
    expect(isTeardownExit({})).toBe(false);
  });
});

describe('collapseTeardown', () => {
  it('folds a burst into one row that says what it was', () => {
    const rows = [at(0), at(6, { serviceName: 'audio' }), at(7), at(13), at(21), at(27)];
    const out = collapseTeardown(rows);
    expect(out).toHaveLength(1);
    expect(out[0]!.message).toMatch(/shut down|teardown/i);
    expect(out[0]!.message).toContain('6');
  });

  it('leaves a lone crash exactly as it was', () => {
    const real = at(0, { exitCode: -36861 });
    expect(collapseTeardown([real])).toEqual([real]);
  });

  it('keeps a real crash that happens to sit beside a teardown', () => {
    const rows = [at(0, { exitCode: -36861 }), at(5), at(9), at(14)];
    const out = collapseTeardown(rows);
    expect(out).toHaveLength(2);
    expect(out.some((r) => String(r.context?.exitCode) === '-36861')).toBe(true);
  });

  it('does not fold two teardowns an hour apart into one', () => {
    const rows = [at(0), at(5), at(9), at(3_600_000), at(3_600_005), at(3_600_009)];
    expect(collapseTeardown(rows)).toHaveLength(2);
  });

  it('needs more than two to call it a teardown — a pair is just a pair', () => {
    const rows = [at(0), at(5)];
    expect(collapseTeardown(rows)).toHaveLength(2);
  });

  it('leaves rows that are not process deaths alone', () => {
    const watch = {
      ts: 1,
      source: 'main',
      type: 'uncaught',
      message: 'EPERM: operation not permitted, watch',
    };
    expect(collapseTeardown([watch])).toEqual([watch]);
  });

  it('keeps the burst in order with everything else', () => {
    const watch = { ts: 1789456750000, source: 'main', type: 'uncaught', message: 'EPERM' };
    const out = collapseTeardown([watch, at(0), at(5), at(9)]);
    expect(out[0]).toBe(watch);
    expect(out).toHaveLength(2);
  });
});

import { isDevReloadTransient } from './teardown';

/**
 * An error against a module version that no longer exists.
 *
 * The same log holds 19 of these from one afternoon of live editing:
 * `Plus is not defined`, `ChevronRight is not defined`, `useCallback is not
 * defined`. Every stack points at `http://localhost:5173/src/…?t=1789369867341`
 * — Vite's HMR timestamp — and every import they name is present in the file
 * today. They happened, and they cannot be acted on: the module they happened
 * in was replaced seconds later.
 *
 * With the watcher EPERMs handled, these become the top of the report. A
 * health check whose leading item is unreproducible is a health check nobody
 * reads, so they are marked rather than ranked.
 */
describe('isDevReloadTransient', () => {
  it('knows a stack against an HMR module version', () => {
    expect(
      isDevReloadTransient({
        ts: 1,
        message: 'Plus is not defined',
        stack:
          'ReferenceError: Plus is not defined\n    at ProjectRow (http://localhost:5173/src/components/hub/ProjectsSection.tsx?t=1789376283077:229:48)',
      })
    ).toBe(true);
  });

  /**
   * The timestamp says the MODULE was replaced. It does not say the error was
   * unreproducible, and a rule that reads it that way dismisses every renderer
   * error in a file the developer is currently editing — which is where new
   * bugs live.
   *
   * Measured on this machine's log: 23 rows carry an HMR timestamp. 22 are the
   * `X is not defined` class this rule was written for. The 23rd is
   * `TypeError: Cannot read properties of undefined (reading 'toLowerCase')`
   * in `SettingsLayout`, which was a real bug — it survived unacted-on until
   * an unrelated commit (7aa8ee99, the settings Find field going) deleted the
   * line by accident.
   *
   * The doc's own argument is what draws the line: "every import they name is
   * present in the file today". That is a property of a missing BINDING. A
   * TypeError on undefined data is reproducible by doing the same thing again.
   */
  it('keeps a missing binding in a module that was NOT replaced', () => {
    // Both halves have to hold. A `X is not defined` with no timestamp is an
    // import that is genuinely absent from a module still being served —
    // reproducible by loading the page again, and the one case where this
    // message is a bug rather than a race.
    expect(
      isDevReloadTransient({
        ts: 1,
        message: 'Sparkline is not defined',
        stack:
          'ReferenceError: Sparkline is not defined\n' +
          '    at PulsePane (http://localhost:5173/src/components/pulse/PulsePane.tsx:41:9)',
      })
    ).toBe(false);
  });

  it('does not dismiss a real TypeError just because the module was replaced', () => {
    expect(
      isDevReloadTransient({
        ts: 1,
        message: "Cannot read properties of undefined (reading 'toLowerCase')",
        stack:
          "TypeError: Cannot read properties of undefined (reading 'toLowerCase')\n" +
          '    at SettingsLayout (http://localhost:5173/src/components/settings/SettingsLayout.tsx?t=1789465330349:61:25)',
      })
    ).toBe(false);
  });

  it('still knows the shape it was written for, however the message is spelled', () => {
    for (const message of ['ChevronRight is not defined', 'useCallback is not defined']) {
      expect(
        isDevReloadTransient({
          ts: 1,
          message,
          stack: `ReferenceError: ${message}\n    at X (http://localhost:5173/src/App.tsx?t=1789405908653:175:5)`,
        }),
        message
      ).toBe(true);
    }
  });

  it('does not mark a dev-server stack with no HMR version', () => {
    // Served by Vite but not a replaced module — this one is reproducible.
    expect(
      isDevReloadTransient({
        ts: 1,
        message: 'boom',
        stack: 'Error: boom\n    at x (http://localhost:5173/src/main.tsx:10:1)',
      })
    ).toBe(false);
  });

  it('does not mark a packaged-app stack', () => {
    expect(
      isDevReloadTransient({
        ts: 1,
        message: 'boom',
        stack: 'Error: boom\n    at y (file:///C:/Program%20Files/Vellum/app.asar/out/main/index.js:1:1)',
      })
    ).toBe(false);
  });

  it('does not mark a row with no stack at all', () => {
    expect(isDevReloadTransient({ ts: 1, message: 'EPERM: operation not permitted, watch' })).toBe(
      false
    );
  });
});

/**
 * One event wrote 184 rows.
 *
 * `collapseTeardown` makes this argument for process deaths: "Electron fires
 * an event per service it loses… a report ranked by count read that as the
 * app’s dominant failure when it was a taskkill." The same thing happens one
 * layer up, at thirty times the scale, and nothing folded it.
 *
 * Measured on this machine’s packaged log, 200 rows spanning July to
 * September:
 *
 *   184  main  rejection  "Object has been destroyed"   ← all within 0.1s
 *    15  renderer rejection  WebAssembly CSP
 *     1  main  uncaught   spawn …bash.exe ENOENT
 *
 * All 184 carry one timestamp second, 2026-07-06 04:30:46: a window closing
 * while queued broadcasts were still in flight. That is one fact — "the app
 * tore down with work outstanding" — and the log stored it as 184. Run over
 * the whole file, the fold takes 200 rows to 17, and the 15 WebAssembly rows
 * survive as 15 because they are spread over time.
 *
 * Checked rather than assumed: `vellum doctor` already filters to seven days,
 * so a July burst was never in its report and today’s output does not change.
 * This is for a burst INSIDE the window — the one that just happened, which
 * is the only one anybody can act on.
 *
 * Folded at READ time, like its neighbour, and for the same reason: the rows
 * are evidence. What they must not be is 184 facts.
 */
describe('collapseRepeats', () => {
  const rej = (ts: number, message = 'Object has been destroyed') => ({
    ts,
    source: 'main',
    type: 'rejection',
    message,
  });

  it('folds a burst of identical rejections into one row', () => {
    const rows = [rej(1000), rej(1010), rej(1020), rej(1030), rej(1090)];
    const out = collapseRepeats(rows);
    expect(out).toHaveLength(1);
    expect(out[0]!.message).toContain('Object has been destroyed');
    expect(out[0]!.message, 'the count is the point of keeping the row').toContain('5');
  });

  it('keeps the first timestamp, which is when it happened', () => {
    expect(collapseRepeats([rej(1000), rej(1010), rej(1020)])[0]!.ts).toBe(1000);
  });

  it('leaves two of a kind alone — that is a coincidence', () => {
    expect(collapseRepeats([rej(1000), rej(1010)])).toHaveLength(2);
  });

  it('does not fold the same error five seconds apart', () => {
    // A poller throwing on a timer is a recurring bug, and folding it would
    // hide exactly the thing worth seeing.
    const rows = [rej(0), rej(5000), rej(10_000), rej(15_000)];
    expect(collapseRepeats(rows)).toHaveLength(4);
  });

  it('does not fold different errors that happen together', () => {
    const rows = [rej(1000, 'a'), rej(1005, 'b'), rej(1010, 'c')];
    expect(collapseRepeats(rows)).toHaveLength(3);
  });

  it('separates two bursts of the same error', () => {
    const rows = [rej(0), rej(10), rej(20), rej(60_000), rej(60_010), rej(60_020)];
    expect(collapseRepeats(rows)).toHaveLength(2);
  });

  it('a lone error is returned untouched', () => {
    const one = rej(1000);
    expect(collapseRepeats([one])).toEqual([one]);
  });

  it('source and type are part of being the same error', () => {
    // Same words from the renderer and from main are two different bugs.
    const rows = [
      rej(1000),
      { ...rej(1005), source: 'renderer' },
      { ...rej(1010), source: 'renderer' },
    ];
    expect(collapseRepeats(rows)).toHaveLength(3);
  });
});

/**
 * A fold nobody calls folds nothing.
 *
 *  is the only reader of the crash log, and this repository
 * keeps finding the same shape: a subsystem built, tested, and one line from
 * reaching anyone. Comments out first, because the paragraph above the call
 * names the symbol a gate is looking for.
 */
it('vellum doctor applies both folds', () => {
  const src = stripComments(
    readFileSync(join(process.cwd(), 'src', 'cli', 'sub-commands', 'doctor.ts'), 'utf-8')
  );
  expect(src, 'the crash report counts a burst as N crashes again').toMatch(
    /collapseRepeats\s*\(/
  );
  expect(src).toMatch(/collapseTeardown\s*\(/);
});

