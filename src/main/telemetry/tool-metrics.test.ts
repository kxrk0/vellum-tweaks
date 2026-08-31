import { describe, it, expect, beforeEach } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ToolMetricsStore, MIN_CALLS_FOR_HINT, ALTERNATIVES } from './tool-metrics';
import { allTools } from '../tools/registry';

const WS = 'C:/work/project';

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
