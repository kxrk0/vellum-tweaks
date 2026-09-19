import { describe, it, expect } from 'vitest';
import { isTeardownExit, collapseTeardown } from './teardown';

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
