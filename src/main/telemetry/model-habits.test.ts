import { describe, it, expect, afterAll } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HABIT_RATE_FOR_LINE, MIN_TURNS_FOR_HABIT, habitLines, habitRows, parseHabitFile } from './model-habits';
import { ToolMetricsStore } from './tool-metrics';

const dir = mkdtempSync(join(tmpdir(), 'vlm-habits-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('habitLines', () => {
  it('says nothing until the model has enough turns to judge', () => {
    expect(habitLines({ turns: MIN_TURNS_FOR_HABIT - 1, repairs: { 'said-twice': 7 } })).toEqual([]);
  });

  it('names a habit at the gate and not below it, commonest first', () => {
    const turns = 40;
    const at = Math.ceil(turns * HABIT_RATE_FOR_LINE);
    const lines = habitLines({ turns, repairs: { 'said-twice': at + 4, 'tag-wrapped-args': at, 'cut-off': at - 1 } });
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/attempt_completion's `result`/);
    expect(lines[1]).toMatch(/XML tags/);
  });
});

describe('habitRows / parseHabitFile', () => {
  it('lists every repaired kind, marks the ones in the prompt, busiest model first', () => {
    const rows = habitRows({
      small: { turns: 3, repairs: { 'arg-leak': 3 } },
      big: { turns: 50, repairs: { 'cut-off': 2, 'said-twice': 20 } },
    });
    expect(rows.map((r) => r.model)).toEqual(['big', 'small']);
    expect(rows[0]!.repairs).toEqual([
      { kind: 'said-twice', count: 20, rate: 0.4, inPrompt: true },
      { kind: 'cut-off', count: 2, rate: 0.04, inPrompt: false },
    ]);
    // Three turns cannot put anything in the prompt, however bad they were.
    expect(rows[1]!.repairs[0]!.inPrompt).toBe(false);
  });

  it('drops malformed records and unknown kinds from a file on disk', () => {
    expect(parseHabitFile({ a: { turns: 'x', repairs: {} }, b: { turns: 4, repairs: { 'said-twice': 2, bogus: 9 } } })).toEqual({
      b: { turns: 4, repairs: { 'said-twice': 2 } },
    });
    expect(parseHabitFile(null)).toEqual({});
  });
});

describe('ToolMetricsStore habits', () => {
  it('persists turns and repairs, and hands the lines to the model that earned them only', () => {
    const file = join(dir, 'metrics.json');
    const a = new ToolMetricsStore(file);
    for (let i = 0; i < 10; i++) a.recordTurn('deepseek-flash');
    for (let i = 0; i < 4; i++) a.recordRepair('deepseek-flash', 'tag-wrapped-args');
    a.recordTurn('gpt-oss:120b');
    a.flush();

    const b = new ToolMetricsStore(file);
    // No tool history in this folder at all: the habit still reaches the prompt.
    expect(b.hints(join(dir, 'fresh-project'), 'deepseek-flash').some((l) => /XML tags/.test(l))).toBe(true);
    expect(b.hints(join(dir, 'fresh-project'), 'gpt-oss:120b')).toEqual([]);
    expect(b.habitSnapshot()[0]).toMatchObject({ model: 'deepseek-flash', turns: 10 });
  });
});
