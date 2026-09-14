import { describe, it, expect } from 'vitest';
import { stepFlow, splitLive } from './run-flow';
import type { RunStep } from './run-present';

describe('stepFlow', () => {
  it('lets the observing tools leave a trail', () => {
    // Each one only makes sense after the one before it, and none of them
    // changed anything.
    for (const name of [
      'read_file',
      'list_files',
      'search_files',
      'search_code',
      'web_search',
      'web_fetch_markdown',
      'take_screenshot',
      'browser',
    ]) {
      expect(stepFlow(name), name).toBe('line');
    }
  });

  it('gives the working tools one slot to replace each other in', () => {
    for (const name of [
      'write_to_file',
      'replace_in_file',
      'execute_command',
      'update_plan',
      'new_task',
      'sessions',
      'run_skill',
    ]) {
      expect(stepFlow(name), name).toBe('slot');
    }
  });

  it('puts an unknown tool in the slot rather than the trail', () => {
    // The failure modes are not symmetric: a write shown as a line is noise,
    // a read that replaces the previous one erases the trail.
    expect(stepFlow('mcp.github.create_issue')).toBe('slot');
    expect(stepFlow('')).toBe('slot');
  });
});

describe('planning', () => {
  it('takes the slot like the other work tools', () => {
    expect(stepFlow('update_plan')).toBe('slot');
  });
});

describe('splitLive', () => {
  const think = (key: string): RunStep => ({
    kind: 'thinking',
    key,
    memberIndex: 0,
    text: 't',
    startedAt: 0,
    endedAt: 1,
    secs: 1,
  });
  const call = (key: string, name: string): RunStep & { name: string } =>
    ({ kind: 'tool', key, sig: key, id: key, ids: [key], count: 1, retries: 0, thought: null, name }) as never;
  const flowOf = (s: RunStep): 'line' | 'slot' =>
    s.kind === 'thinking' ? 'line' : stepFlow((s as unknown as { name: string }).name);

  it('keeps the trail in the order it happened, around the slot', () => {
    // The reason the split exists: rendering the slot after every line put a
    // thought below reads that came after it.
    const steps = [
      call('r1', 'read_file'),
      think('t1'),
      call('w1', 'write_to_file'),
      call('r2', 'read_file'),
      think('t2'),
    ];
    const view = splitLive(steps, flowOf);
    expect(view.before.map((s) => s.key)).toEqual(['r1', 't1']);
    expect(view.slot?.key).toBe('w1');
    expect(view.after.map((s) => s.key)).toEqual(['r2', 't2']);
  });

  it('keeps only the newest slot step', () => {
    const steps = [call('w1', 'write_to_file'), call('c1', 'execute_command')];
    const view = splitLive(steps, flowOf);
    expect(view.slot?.key).toBe('c1');
    expect(view.before).toHaveLength(0);
    expect(view.after).toHaveLength(0);
  });

  it('is all trail when no work step has happened yet', () => {
    const steps = [think('t1'), call('r1', 'read_file')];
    const view = splitLive(steps, flowOf);
    expect(view.slot).toBeNull();
    expect(view.before.map((s) => s.key)).toEqual(['t1', 'r1']);
  });
});
