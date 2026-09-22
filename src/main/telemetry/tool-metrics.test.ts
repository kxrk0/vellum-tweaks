import { describe, it, expect, beforeEach } from 'vitest';
import { mkdtempSync, existsSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  ToolMetricsStore,
  MIN_CALLS_FOR_HINT,
  ALTERNATIVES,
  TOKENS_PER_CALL_FOR_HINT,
  pruneVanished, mergeSpellings } from './tool-metrics';
import { allTools } from '../tools/registry';

import { canonicalRoot } from '../workspace/canonical-root';

const WS = 'C:/work/project';
/** A root that is really on disk, for the cases that RELOAD a store: the
 *  constructor drops workspaces whose directory is gone. */
const LIVE_WS = mkdtempSync(path.join(tmpdir(), 'vlm-metrics-ws-'));

function freshStore(): ToolMetricsStore {
  const dir = mkdtempSync(path.join(tmpdir(), 'vlm-metrics-'));
  return new ToolMetricsStore(path.join(dir, 'tool-metrics.json'));
}

let store: ToolMetricsStore;
beforeEach(() => { store = freshStore(); });

describe('ALTERNATIVES', () => {
  // A hint fires exactly when a workspace is already going badly, and it is
  // read by a model that will call whatever it names. This map went on
  // recommending multi_edit_file / apply_unified_diff / delete_lines long
  // after the 118-to-16 cut deleted all three, so the recovery advice was a
  // tool that does not exist.
  const registered = new Set(allTools(undefined).map((t) => t.definition.name));

  it('only recommends tools the model actually has', () => {
    for (const [tool, alt] of Object.entries(ALTERNATIVES)) {
      expect(registered.has(alt), `${tool} -> ${alt} is not a registered tool`).toBe(true);
    }
  });

  it('never recommends a tool as its own alternative', () => {
    for (const [tool, alt] of Object.entries(ALTERNATIVES)) {
      expect(alt).not.toBe(tool);
    }
  });
});

/**
 * The pooled bucket is every model that has ever run in the workspace, and
 * this machine keeps around ten in rotation. Averaging them put the hint in
 * front of the wrong model in both directions.
 */
/**
 * The half the module criticises in its own doc, and then shipped without.
 *
 * `recordFault` exists because "a rate without a shape cannot be acted on. A
 * model told `execute_command` fails 30% of the time here learns to hesitate;
 * a model told `&&` is not a chain in this shell learns to stop writing it."
 * The rate half reaches the prompt through `hints()`. The SHAPE half reaches
 * `faultShapes()`, whose only consumer is `brain-store`'s pitfalls section —
 * which is written by a deliberate build, into `.vellum/brain/`, on the
 * projects that have one. Everywhere else the shape was recorded and read by
 * nobody, and the prompt carried the hesitation line the doc argues against.
 */
describe('ToolMetricsStore.hints — the shape, not only the rate', () => {
  const log = (tool: string, n: number, faults: number, text?: string): void => {
    for (let i = 0; i < n; i++) {
      store.record(WS, tool, 10, i < faults, 0, undefined, i < faults);
      if (i < faults && text) store.recordFault(WS, tool, text);
    }
  };

  it('names the failure a flaky tool keeps hitting', () => {
    log('execute_command', 10, 5, "bash: syntax error near unexpected token `&&'");
    const line = store.hints(WS).find((h) => h.includes('execute_command'));
    expect(line).toBeTruthy();
    expect(line).toContain('syntax error');
  });

  it('still says the rate — the shape is an addition, not a replacement', () => {
    log('execute_command', 10, 5, 'bash: command not found: pnpm');
    const line = store.hints(WS).find((h) => h.includes('execute_command'))!;
    expect(line).toMatch(/50% of its 10 calls/);
  });

  it('keeps the alternative for a tool that has one', () => {
    log('replace_in_file', 10, 5, 'Failed to match 1/1 block(s) — SEARCH not found.');
    const line = store.hints(WS).find((h) => h.includes('replace_in_file'))!;
    expect(line).toContain(ALTERNATIVES['replace_in_file']);
    expect(line).toContain('SEARCH not found');
  });

  it('gives each tool its own failure, not the loudest one in the workspace', () => {
    // Two flaky tools in one workspace is the common case once a run goes
    // badly, and a model told replace_in_file's usual failure is a shell
    // syntax error is worse off than one told nothing.
    log('execute_command', 10, 6, "bash: syntax error near unexpected token `&&'");
    log('replace_in_file', 10, 5, 'Failed to match 1/1 block(s) — SEARCH not found.');
    const lines = store.hints(WS);
    const exec = lines.find((h) => h.includes('execute_command'))!;
    const edit = lines.find((h) => h.includes('replace_in_file'))!;
    expect(exec).toContain('syntax error');
    expect(exec).not.toContain('SEARCH not found');
    expect(edit).toContain('SEARCH not found');
    expect(edit).not.toContain('syntax error');
  });

  it('says nothing about a shape seen once — that is an accident, not a property', () => {
    // MIN_FAULT_OCCURRENCES is 2: one occurrence is not yet a pattern, and
    // naming it would teach the model to avoid a one-off.
    for (let i = 0; i < 10; i++) store.record(WS, 'execute_command', 10, i < 5, 0, undefined, i < 5);
    store.recordFault(WS, 'execute_command', 'a one-off failure nobody repeats');
    const line = store.hints(WS).find((h) => h.includes('execute_command'))!;
    expect(line).not.toContain('one-off');
    expect(line).toContain('double-check inputs');
  });

  it('carries no content — a shape is normalised before it is stored', () => {
    log('execute_command', 10, 5, "ENOENT: no such file 'C:/Users/oguz/secret/token.txt' at line 42");
    const line = store.hints(WS).find((h) => h.includes('execute_command'))!;
    expect(line).not.toContain('token.txt');
    expect(line).not.toContain('oguz');
  });
});

describe('ToolMetricsStore.hints — whose record answers', () => {
  /** n calls of `tool` by `model`, the first `faults` of them the tool's own fault. */
  function log(tool: string, model: string, n: number, faults: number): void {
    for (let i = 0; i < n; i++) store.record(WS, tool, 10, i < faults, 0, model, i < faults);
  }

  it('hints the model that is failing, though the pooled average never reaches the gate', () => {
    log('replace_in_file', 'flaky', 10, 6);   // 60%
    log('replace_in_file', 'steady', 40, 0);  // 0% — pools the pair down to 12%
    expect(store.hints(WS)).toEqual([]);      // pooled: silent, as it was

    const hints = store.hints(WS, 'flaky');
    expect(hints).toHaveLength(1);
    expect(hints[0]).toContain('60%');
    expect(hints[0]).toContain('here on this model');
  });

  it('does not hand a model a warning another model earned', () => {
    log('replace_in_file', 'flaky', 40, 36);  // 90%
    log('replace_in_file', 'steady', 10, 0);  // 0% — pools to 72%, over the gate
    expect(store.hints(WS)).toHaveLength(1);  // pooled would warn everyone

    expect(store.hints(WS, 'steady')).toEqual([]);
  });

  it('falls back to the workspace when this model has no record of the tool yet', () => {
    log('replace_in_file', 'veteran', 20, 12);
    // A newcomer under the floor has no evidence of its own; the workspace's
    // experience is the best prior it has.
    log('replace_in_file', 'newcomer', 2, 0);

    const hints = store.hints(WS, 'newcomer');
    expect(hints).toHaveLength(1);
    expect(hints[0]).toContain('in this workspace');
    expect(hints[0]).not.toContain('this model');
  });

  it('is unchanged when no model is named', () => {
    log('execute_command', 'a', 10, 5);
    expect(store.hints(WS)[0]).toContain('in this workspace');
    expect(store.hints(WS, 'never-ran-here')[0]).toContain('in this workspace');
  });
});

describe('ToolMetricsStore.hints', () => {
  it('stays silent below the sample-size floor', () => {
    for (let i = 0; i < MIN_CALLS_FOR_HINT - 1; i++) store.record(WS, 'replace_in_file', 10, true);
    expect(store.hints(WS)).toEqual([]);
  });

  it('speaks with an alternative once a flaky edit tool earns it', () => {
    for (let i = 0; i < 10; i++) store.record(WS, 'replace_in_file', 10, i < 4);
    const hints = store.hints(WS);
    expect(hints).toHaveLength(1);
    expect(hints[0]).toContain('replace_in_file');
    expect(hints[0]).toContain('40%');
    expect(hints[0]).toContain('write_to_file');
  });

  it('warns without an alternative for non-edit tools', () => {
    for (let i = 0; i < 10; i++) store.record(WS, 'execute_command', 10, i < 5);
    const hints = store.hints(WS);
    expect(hints[0]).toContain('execute_command');
    expect(hints[0]).toContain('double-check');
  });

  it('reliable tools never hint', () => {
    for (let i = 0; i < 50; i++) store.record(WS, 'read_file', 5, i === 0);
    expect(store.hints(WS)).toEqual([]);
  });

  it('scopes to the workspace', () => {
    for (let i = 0; i < 10; i++) store.record(WS, 'replace_in_file', 10, true);
    expect(store.hints('D:/other')).toEqual([]);
  });

  it('names the tool whose results run heavy, with the narrower way to ask', () => {
    const chars = TOKENS_PER_CALL_FOR_HINT * 4 * 2;
    for (let i = 0; i < 10; i++) store.record(WS, 'read_file', 5, false, chars);
    for (let i = 0; i < 10; i++) store.record(WS, 'list_files', 5, false, 200);
    const hints = store.hints(WS);
    expect(hints).toHaveLength(1);
    expect(hints[0]).toContain('read_file');
    expect(hints[0]).toContain('6k tokens');
    expect(hints[0]).toContain('start_line');
  });

  it('a heavy write is not a heavy tool', () => {
    for (let i = 0; i < 10; i++) store.record(WS, 'write_to_file', 5, false, 100_000);
    expect(store.hints(WS)).toEqual([]);
  });

  it('a light tool below the floor says nothing', () => {
    for (let i = 0; i < 10; i++) store.record(WS, 'read_file', 5, false, 2000);
    expect(store.hints(WS)).toEqual([]);
  });

  it('caps at three hints, worst first', () => {
    for (const tool of ['a', 'b', 'c', 'd']) {
      const failures = { a: 10, b: 9, c: 8, d: 7 }[tool]!;
      for (let i = 0; i < 10; i++) store.record(WS, tool, 10, i < failures);
    }
    const hints = store.hints(WS);
    expect(hints).toHaveLength(3);
    expect(hints[0]).toContain('`a`');
  });
});

describe('ToolMetricsStore.snapshot', () => {
  it('returns busiest-first rows with rates and averages', () => {
    for (let i = 0; i < 4; i++) store.record(WS, 'read_file', 100, false);
    for (let i = 0; i < 2; i++) store.record(WS, 'execute_command', 3000, i === 0);
    const rows = store.snapshot(WS);
    expect(rows[0]).toMatchObject({ tool: 'read_file', calls: 4, errorRate: 0, avgMs: 100 });
    expect(rows[1]).toMatchObject({ tool: 'execute_command', calls: 2, errorRate: 0.5, avgMs: 3000 });
  });
});

describe('ToolMetricsStore context cost', () => {
  it('reports what a tool typically costs in context per call', () => {
    // 4 chars per token, so 8000 chars over 2 calls is ~1000 tokens a call.
    store.record(WS, 'read_file', 10, false, 4000);
    store.record(WS, 'read_file', 10, false, 4000);
    const row = store.snapshot(WS).find((r) => r.tool === 'read_file');
    expect(row?.avgTokens).toBe(1000);
  });

  it('is zero for a tool that has never returned anything', () => {
    store.record(WS, 'attempt_completion', 5, false);
    const row = store.snapshot(WS).find((r) => r.tool === 'attempt_completion');
    expect(row?.avgTokens).toBe(0);
  });

  it('a cheap-but-constant tool can outrank an expensive rare one', () => {
    // The point of measuring per call AND per calls: 400 small reads cost more
    // context than one enormous command dump.
    for (let i = 0; i < 400; i++) store.record(WS, 'search_files', 5, false, 3000);
    store.record(WS, 'execute_command', 5, false, 160_000);

    const rows = store.snapshot(WS);
    const search = rows.find((r) => r.tool === 'search_files')!;
    const exec = rows.find((r) => r.tool === 'execute_command')!;
    expect(exec.avgTokens).toBeGreaterThan(search.avgTokens);
    expect(search.avgTokens * search.calls).toBeGreaterThan(exec.avgTokens * exec.calls);
  });

  it('survives a metrics file written before output size was tracked', () => {
    // Old rows have no totalOutChars; they must read as 0, not NaN.
    const fresh = freshStore();
    // Seeded under the key the store itself computes. `WS` is the
    // forward-slash spelling a POSIX shell produces, and the store
    // canonicalises both ends since one folder was found keyed two ways on a
    // real machine — so reaching past the API with a raw key writes
    // somewhere nothing reads.
    (fresh as unknown as { data: Record<string, Record<string, unknown>> }).data = {
      [canonicalRoot(WS)]: { read_file: { calls: 3, errors: 0, totalMs: 30 } },
    };
    expect(fresh.snapshot(WS)[0]?.avgTokens).toBe(0);
  });

  it('negative output length cannot subtract from the total', () => {
    store.record(WS, 'read_file', 10, false, -5000);
    expect(store.snapshot(WS)[0]?.avgTokens).toBe(0);
  });
});

describe('per-model tool reliability', () => {
  it('separates the same tool across two models', () => {
    // The question the model picker cannot answer today: which of the ten
    // models in rotation is the one failing here.
    for (let i = 0; i < 10; i++) store.record(WS, 'write_to_file', 10, i < 4, 0, 'gemma4');
    for (let i = 0; i < 10; i++) store.record(WS, 'write_to_file', 10, false, 0, 'gpt-oss:120b');

    const rows = store.byModelSnapshot(WS);
    const gemma = rows.find((r) => r.model === 'gemma4')!;
    const oss = rows.find((r) => r.model === 'gpt-oss:120b')!;
    expect(gemma.errorRate).toBeCloseTo(0.4);
    expect(oss.errorRate).toBe(0);
  });

  it('ranks the worst offender first, not the busiest', () => {
    for (let i = 0; i < 50; i++) store.record(WS, 'read_file', 5, false, 0, 'trusty');
    for (let i = 0; i < 10; i++) store.record(WS, 'replace_in_file', 5, i < 9, 0, 'flaky');
    expect(store.byModelSnapshot(WS)[0]!.model).toBe('flaky');
  });

  it('stays quiet below the sample floor', () => {
    for (let i = 0; i < MIN_CALLS_FOR_HINT - 1; i++) {
      store.record(WS, 'read_file', 5, true, 0, 'barely-used');
    }
    expect(store.byModelSnapshot(WS)).toEqual([]);
  });

  it('a call with no model still lands in the workspace totals', () => {
    // The HTTP tool runner and other non-agent callers pass no model; losing
    // their calls from the workspace view would understate real usage.
    for (let i = 0; i < 10; i++) store.record(WS, 'read_file', 5, false);
    expect(store.snapshot(WS)[0]!.calls).toBe(10);
    expect(store.byModelSnapshot(WS)).toEqual([]);
  });

  it('does not leak the models of one workspace into another', () => {
    for (let i = 0; i < 10; i++) store.record(WS, 'read_file', 5, true, 0, 'm1');
    for (let i = 0; i < 10; i++) store.record('C:/other', 'read_file', 5, true, 0, 'm2');
    expect(store.byModelSnapshot(WS).map((r) => r.model)).toEqual(['m1']);
  });

  it('reads a metrics file written before the model dimension existed', () => {
    const fresh = freshStore();
    // Under the store's own key — see the note on the avgTokens case above.
    (fresh as unknown as { data: Record<string, unknown> }).data = {
      [canonicalRoot(WS)]: { read_file: { calls: 4, errors: 0, totalMs: 40 } },
    };
    // Old history survives; the per-model view is simply empty until new calls
    // arrive, rather than the whole file being discarded as unreadable.
    expect(fresh.snapshot(WS)[0]!.calls).toBe(4);
    expect(fresh.byModelSnapshot(WS)).toEqual([]);
  });
});
/**
 * A hint is about the TOOL. Measured in this workspace, execute_command sat
 * at 31% errors — every one a command the model ran that exited non-zero,
 * which is the world answering, not the tool failing — and the old rate would
 * have put "double-check inputs" in the system prompt for a tool that worked
 * every time. Faults are the count that means something.
 */
describe('ToolMetricsStore faults vs errors', () => {
  function fresh() {
    const dir = mkdtempSync(path.join(tmpdir(), 'vlm-metrics-'));
    return new ToolMetricsStore(path.join(dir, 'm.json'));
  }

  it('does not hint on a tool whose errors were exits or refusals', () => {
    const store = fresh();
    for (let i = 0; i < MIN_CALLS_FOR_HINT + 4; i++) {
      // isError true, isFault false: the command failed, the tool did not.
      store.record('/ws', 'execute_command', 10, true, 0, 'm', false);
    }
    expect(store.hints('/ws')).toEqual([]);
  });

  it('still hints on a tool whose errors were its own', () => {
    const store = fresh();
    for (let i = 0; i < MIN_CALLS_FOR_HINT + 4; i++) {
      store.record('/ws', 'search_files', 10, true, 0, 'm', true);
    }
    expect(store.hints('/ws').join(' ')).toMatch(/search_files/);
  });

  it('keeps the raw error rate for the dashboard', () => {
    const store = fresh();
    for (let i = 0; i < 10; i++) store.record('/ws', 'execute_command', 10, i < 3, 0, 'm', false);
    const row = store.snapshot('/ws').find((r) => r.tool === 'execute_command');
    expect(row?.errorRate).toBeCloseTo(0.3);
  });

  it('defaults isFault to isError so old call sites keep their meaning', () => {
    const store = fresh();
    for (let i = 0; i < MIN_CALLS_FOR_HINT + 4; i++) store.record('/ws', 'read_file', 10, true);
    expect(store.hints('/ws').join(' ')).toMatch(/read_file/);
  });
});

/**
 * What a host that ENDS needs, and the desktop never noticed.
 *
 * The flush is debounced and the timer is unref'd, deliberately: a window
 * must not stay open for a statistics write, and over a session of hours the
 * timer always gets its turn. A one-shot run has no hours. Measured against
 * this class in a child process: ten recorded calls, `process.exitCode` set,
 * loop drained — and no file at all. Wiring `toolMetrics` into `vellum task`
 * without a flush would record and discard on every run, forever.
 */
describe('ToolMetricsStore.flush', () => {
  const freshPath = (): string =>
    path.join(mkdtempSync(path.join(tmpdir(), 'vlm-flush-')), 'tool-metrics.json');

  it('writes what was recorded, without waiting for the debounce', () => {
    const file = freshPath();
    const s = new ToolMetricsStore(file);
    for (let i = 0; i < MIN_CALLS_FOR_HINT + 2; i++) {
      // A REAL directory: a reload prunes workspaces that are gone, so a
      // fixture path would test the pruning rather than the flush.
      s.record(LIVE_WS, 'execute_command', 10, i < 4, 100, 'model-a', i < 4);
    }
    // Nothing on disk yet — this is the state a short run exits in.
    expect(existsSync(file), 'the debounce wrote early, so this proves nothing').toBe(false);

    s.flush();

    expect(existsSync(file)).toBe(true);
    // And a fresh store reads the counters back, which is what makes the
    // hints accumulate across runs rather than starting over each time.
    const reloaded = new ToolMetricsStore(file);
    expect(reloaded.snapshot(LIVE_WS).find((r) => r.tool === 'execute_command')?.calls).toBe(
      MIN_CALLS_FOR_HINT + 2
    );
  });

  it('is safe with nothing pending, and safe twice', () => {
    const file = freshPath();
    const s = new ToolMetricsStore(file);
    expect(() => s.flush()).not.toThrow();
    s.record(LIVE_WS, 'read_file', 5, false, 10, 'model-a', false);
    s.flush();
    expect(() => s.flush()).not.toThrow();
    expect(new ToolMetricsStore(file).snapshot(LIVE_WS).length).toBe(1);
  });
});

/**
 * A counter file keyed by absolute path, never pruned.
 *
 * `ToolMetricsStore` keys three maps — `byWorkspace`, `byModel` and `faults` —
 * on the workspace root, and nothing has ever removed one. Every folder the
 * app has opened is still in there, including every throwaway: the eval
 * harness makes a fresh `vlm-eval-<task>-<rand>` temp directory per task per
 * run, and a project-less chat gets a `sessions/<uuid>` sandbox.
 *
 * Measured on this machine, 2026-09-22:
 *
 *   ~/.vellum/cli/tool-metrics.json      86.9 KB   91 keys, 77 gone (85%)
 *   vellum-code-dev/tool-metrics.json    99.1 KB   68 keys,  9 gone
 *
 * 89 of the CLI's 91 sit under a temp or session directory. The file is read
 * and parsed at every start and only grows, and a key whose directory no
 * longer exists can never be consulted again — `hints()`, `snapshot()` and
 * `byModelSnapshot()` all look up the CURRENT root.
 *
 * A directory that still exists is KEPT however idle: its counters have to
 * survive to reach `MIN_CALLS_FOR_HINT`, and a workspace opened once a month
 * is exactly the one this feature is for.
 */
describe('pruneVanished', () => {
  const ws = (paths) => Object.fromEntries(paths.map((p) => [p, { read_file: { calls: 1, errors: 0, totalMs: 1 } }]));

  it('drops a workspace whose directory is gone', () => {
    const out = pruneVanished(
      { byWorkspace: ws(['/live', '/gone']), byModel: {}, faults: {} },
      (p) => p === '/live'
    );
    expect(Object.keys(out.maps.byWorkspace)).toEqual(['/live']);
    expect(out.dropped).toBe(1);
  });

  it('keeps a live directory however small its counts', () => {
    const out = pruneVanished({ byWorkspace: ws(['/live']), byModel: {}, faults: {} }, () => true);
    expect(Object.keys(out.maps.byWorkspace)).toEqual(['/live']);
    expect(out.dropped).toBe(0);
  });

  it('never drops the no-workspace bucket, which is not a path', () => {
    const out = pruneVanished(
      { byWorkspace: ws(['<no-workspace>']), byModel: {}, faults: {} },
      () => false
    );
    expect(Object.keys(out.maps.byWorkspace)).toEqual(['<no-workspace>']);
    expect(out.dropped).toBe(0);
  });

  it('prunes the per-model map on the workspace half of its key', () => {
    const out = pruneVanished(
      {
        byWorkspace: {},
        byModel: {
          ['/gone' + String.fromCharCode(0) + 'gpt-oss']: { read_file: { calls: 1, errors: 0, totalMs: 1 } },
          ['/live' + String.fromCharCode(0) + 'gpt-oss']: { read_file: { calls: 1, errors: 0, totalMs: 1 } },
        },
        faults: {},
      },
      (p) => p === '/live'
    );
    expect(Object.keys(out.maps.byModel)).toEqual(['/live' + String.fromCharCode(0) + 'gpt-oss']);
  });

  it('prunes the fault shapes too', () => {
    const out = pruneVanished(
      {
        byWorkspace: {},
        byModel: {},
        faults: { '/gone': [{ tool: 't', shape: 's', count: 2 }], '/live': [{ tool: 't', shape: 's', count: 2 }] },
      },
      (p) => p === '/live'
    );
    expect(Object.keys(out.maps.faults)).toEqual(['/live']);
  });

  it('keeps a path it could not check, because a failed check is not absence', () => {
    // A network share that times out, a permission error, a path the OS
    // refuses to stat. Dropping on a throw would delete real counters for a
    // reason that has nothing to do with the folder being gone.
    const out = pruneVanished(
      { byWorkspace: ws(['//nas/project']), byModel: {}, faults: {} },
      () => {
        throw new Error('EPERM');
      }
    );
    expect(Object.keys(out.maps.byWorkspace)).toEqual(['//nas/project']);
    expect(out.dropped).toBe(0);
  });

  it('counts every map it emptied, once per workspace', () => {
    const out = pruneVanished(
      {
        byWorkspace: ws(['/gone']),
        byModel: { ['/gone' + String.fromCharCode(0) + 'm']: {} },
        faults: { '/gone': [] },
      },
      () => false
    );
    // One workspace left, not three.
    expect(out.dropped).toBe(1);
  });

  it('counts a workspace that survives only in a side map', () => {
    // A file written by an older build, or one whose `byWorkspace` entry was
    // never created. Counting off `byWorkspace` alone would report nothing
    // dropped while two maps were emptied.
    const out = pruneVanished(
      {
        byWorkspace: {},
        byModel: { ['/gone' + String.fromCharCode(0) + 'm']: {} },
        faults: { '/alsogone': [] },
      },
      () => false
    );
    expect(Object.keys(out.maps.byModel)).toEqual([]);
    expect(Object.keys(out.maps.faults)).toEqual([]);
    expect(out.dropped).toBe(2);
  });
});

/**
 * The store applies it, and its checker can tell absent from unreadable.
 *
 * `pruneVanished` above is the rule; these two are the wiring. A sweep that
 * mutated the constructor to skip the call, and one that swapped
 * `statSync(..., { throwIfNoEntry: false })` back for `existsSync`, both
 * survived a suite that only asked the pure function.
 */
describe('ToolMetricsStore drops what is gone, on load', () => {
  it('forgets a workspace whose directory has been deleted', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'vlm-metrics-dead-'));
    const file = path.join(dir, 'tool-metrics.json');
    const doomed = mkdtempSync(path.join(tmpdir(), 'vlm-metrics-doomed-'));

    const s = new ToolMetricsStore(file);
    s.record(doomed, 'read_file', 5, false, 10, 'model-a', false);
    s.record(LIVE_WS, 'read_file', 5, false, 10, 'model-a', false);
    s.flush();
    expect(new ToolMetricsStore(file).snapshot(doomed).length).toBe(1);

    rmSync(doomed, { recursive: true, force: true });

    const reloaded = new ToolMetricsStore(file);
    expect(reloaded.snapshot(doomed).length).toBe(0);
    // And the one still on disk survives, which is the whole point.
    expect(reloaded.snapshot(LIVE_WS).length).toBe(1);
  });

  it('keeps a key it cannot even ask about', () => {
    // `existsSync` swallows every error and answers false, so an unmounted
    // drive or a path the OS refuses would read as deleted and the counters
    // would go on the next flush. A NUL in the path makes the check itself
    // throw, which is the shape of "could not look" rather than "not there".
    const dir = mkdtempSync(path.join(tmpdir(), 'vlm-metrics-unreadable-'));
    const file = path.join(dir, 'tool-metrics.json');
    const unaskable = '/mnt/share' + String.fromCharCode(0) + 'project';

    writeFileSync(
      file,
      JSON.stringify({
        byWorkspace: { [unaskable]: { read_file: { calls: 3, errors: 0, totalMs: 9 } } },
        byModel: {},
        faults: {},
      })
    );

    expect(new ToolMetricsStore(file).snapshot(unaskable).length).toBe(1);
  });
});

/**
 * `setRoot` canonicalises from 2026-09-22, so nothing NEW splits. The files
 * already on disk carry both spellings, and `hints()` reads one key.
 */
describe('mergeSpellings', () => {
  // The canonicaliser is injected, so the Windows arm can be asked from a
  // Linux runner — the `systemPrefixes()` lesson.
  const win = (p: string): string => canonicalRoot(p, true);

  it('folds one folder spelled two ways, adding the counters', () => {
    const { maps, merged } = mergeSpellings(
      {
        byWorkspace: {
          'C:/work/app': { read_file: { calls: 3, errors: 1, totalMs: 30, faults: 1 } },
          'C:\\work\\app': {
            read_file: { calls: 4, errors: 0, totalMs: 40, totalOutChars: 90 },
          },
        },
        byModel: {},
        faults: {},
      },
      win
    );
    expect(Object.keys(maps.byWorkspace)).toEqual(['C:\\work\\app']);
    expect(maps.byWorkspace['C:\\work\\app']!['read_file']).toEqual({
      calls: 7,
      errors: 1,
      totalMs: 70,
      faults: 1,
      totalOutChars: 90,
    });
    expect(merged).toBe(1);
  });

  it('leaves two genuinely different folders apart', () => {
    const { maps, merged } = mergeSpellings(
      {
        byWorkspace: {
          'C:/work/a': { read_file: { calls: 1, errors: 0, totalMs: 1 } },
          'C:/work/b': { read_file: { calls: 1, errors: 0, totalMs: 1 } },
        },
        byModel: {},
        faults: {},
      },
      win
    );
    expect(Object.keys(maps.byWorkspace).sort()).toEqual(['C:\\work\\a', 'C:\\work\\b']);
    expect(merged).toBe(0);
  });

  it('keeps the per-model key intact while folding its workspace half', () => {
    const SEP = String.fromCharCode(0);
    const { maps } = mergeSpellings(
      {
        byWorkspace: {},
        byModel: {
          [`C:/work/app${SEP}gpt-oss`]: { read_file: { calls: 2, errors: 0, totalMs: 2 } },
          [`C:\\work\\app${SEP}gpt-oss`]: { read_file: { calls: 3, errors: 0, totalMs: 3 } },
          [`C:/work/app${SEP}other`]: { read_file: { calls: 1, errors: 0, totalMs: 1 } },
        },
        faults: {},
      },
      win
    );
    expect(Object.keys(maps.byModel).sort()).toEqual([
      `C:\\work\\app${SEP}gpt-oss`,
      `C:\\work\\app${SEP}other`,
    ]);
    expect(maps.byModel[`C:\\work\\app${SEP}gpt-oss`]!['read_file']!.calls).toBe(5);
  });

  it('merges fault shapes and keeps the LATER sighting', () => {
    const { maps } = mergeSpellings(
      {
        byWorkspace: {},
        byModel: {},
        faults: {
          'C:/work/app': [
            { tool: 'replace_in_file', shape: 'no match', sample: 'a', count: 2, lastSeen: 100 },
          ],
          'C:\\work\\app': [
            { tool: 'replace_in_file', shape: 'no match', sample: 'b', count: 3, lastSeen: 900 },
            { tool: 'read_file', shape: 'enoent', sample: 'c', count: 1, lastSeen: 50 },
          ],
        },
      },
      win
    );
    const bucket = maps.faults['C:\\work\\app']!;
    expect(bucket).toHaveLength(2);
    const shared = bucket.find((f) => f.tool === 'replace_in_file')!;
    // "Is this still happening" is what lastSeen answers; the older bucket
    // must not make a live shape look stale.
    expect(shared.count).toBe(5);
    expect(shared.lastSeen).toBe(900);
  });

  it('never canonicalises the no-workspace bucket into a path', () => {
    const { maps } = mergeSpellings(
      {
        byWorkspace: { '<no-workspace>': { read_file: { calls: 1, errors: 0, totalMs: 1 } } },
        byModel: {},
        faults: {},
      },
      win
    );
    expect(Object.keys(maps.byWorkspace)).toEqual(['<no-workspace>']);
  });
});
