// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { attemptsSettled, foldAttempts, keptAttempt, parseAttemptsArgs, parseShortstat } from './attempts';

describe('parseAttemptsArgs', () => {
  it('runs N attempts on the chat\'s own model', () => {
    expect(parseAttemptsArgs('3 Add a CSV export')).toEqual({ ok: true, brief: 'Add a CSV export', models: [null, null, null], acceptance: [], runner: null });
  });

  it('takes the count from the models when none is given', () => {
    expect(parseAttemptsArgs('--models gpt-oss:120b,qwen3-coder Add it')).toEqual({
      ok: true,
      brief: 'Add it',
      models: ['gpt-oss:120b', 'qwen3-coder'],
      acceptance: [],
      runner: null,
    });
  });

  it('holds every lane to the same done-when commands', () => {
    const plan = parseAttemptsArgs('2 Add it\ndone: npm test\ndone: npx tsc --noEmit');
    expect(plan).toMatchObject({ ok: true, brief: 'Add it', acceptance: ['npm test', 'npx tsc --noEmit'] });
  });

  it('cycles the models over a larger count', () => {
    const plan = parseAttemptsArgs('4 --models a,b Add it');
    expect(plan.ok && plan.models).toEqual(['a', 'b', 'a', 'b']);
  });

  it('refuses a count outside 2 to 4, and a missing brief', () => {
    expect(parseAttemptsArgs('1 Add it')).toMatchObject({ ok: false, error: /2 to 4/ });
    expect(parseAttemptsArgs('9 Add it')).toMatchObject({ ok: false, error: /2 to 4/ });
    expect(parseAttemptsArgs('3')).toMatchObject({ ok: false, error: /Usage/ });
    expect(parseAttemptsArgs('Add it')).toMatchObject({ ok: false, error: /Usage/ });
  });
});

const task = (id: string, over: Record<string, unknown> = {}) =>
  ({ id, status: 'completed', createdAt: Number(id.replace(/\D/g, '')) || 0, ...over }) as {
    id: string;
    status: 'completed' | 'running' | 'failed' | 'pending' | 'aborted';
    createdAt: number;
    attemptGroup?: string;
    discarded?: boolean;
    landed?: 'merged' | 'pushed';
    acceptance?: Array<{ command: string; status: 'running' }>;
    check?: { status: 'running' } | { status: 'pass'; stages: [] };
  };

describe('foldAttempts', () => {
  it('folds a group into one row where its first member sorts, lanes in start order', () => {
    const items = foldAttempts([task('t9'), task('a3', { attemptGroup: 'g' }), task('t5'), task('a1', { attemptGroup: 'g' })]);
    expect(items.map((i) => (i.kind === 'task' ? i.task.id : `group:${i.tasks.map((t) => t.id).join(',')}`))).toEqual([
      't9',
      'group:a1,a3',
      't5',
    ]);
  });
});

describe('attemptsSettled / keptAttempt', () => {
  it('is not settled while one attempt runs or its check is still out', () => {
    expect(attemptsSettled([task('a1'), task('a2', { status: 'running' })])).toBe(false);
    expect(attemptsSettled([task('a1'), task('a2', { check: { status: 'running' } })])).toBe(false);
    expect(attemptsSettled([task('a1'), task('a2', { status: 'failed' })])).toBe(true);
    expect(attemptsSettled([task('a1', { acceptance: [{ command: 'npm test', status: 'running' }] })])).toBe(false);
  });

  it('names the kept attempt by its merge, not by what is left standing', () => {
    expect(keptAttempt([task('a1'), task('a2')])).toBeNull();
    // Set aside alone is not kept: a lone failed survivor merged nothing.
    expect(keptAttempt([task('a1', { status: 'failed' }), task('a2', { discarded: true })])).toBeNull();
    // Merged is kept, even while a loser is still waiting to be set aside.
    expect(keptAttempt([task('a1'), task('a2', { landed: 'merged' }), task('a3')])?.id).toBe('a2');
  });
});

describe('parseShortstat', () => {
  it('reads files, insertions and deletions, in any combination', () => {
    expect(parseShortstat(' 3 files changed, 40 insertions(+), 2 deletions(-)')).toEqual({ files: 3, added: 40, removed: 2 });
    expect(parseShortstat(' 1 file changed, 1 insertion(+)')).toEqual({ files: 1, added: 1, removed: 0 });
    expect(parseShortstat(' 1 file changed, 5 deletions(-)')).toEqual({ files: 1, added: 0, removed: 5 });
    expect(parseShortstat('')).toBeNull();
  });
});

describe('foldAttempts with a task plan', () => {
  it('folds a plan\'s steps into one row where its first step sorts', () => {
    const items = foldAttempts([
      { ...task('t9') },
      { ...task('s2'), planId: 'p' },
      { ...task('t5') },
      { ...task('s1'), planId: 'p' },
    ]);
    expect(items.map((i) => i.kind + (i.kind === 'plan' ? `:${i.tasks.length}` : ''))).toEqual(['task', 'plan:2', 'task']);
  });
});

describe('attempts on a runner', () => {
  it('reads --on beside --models, in either order, before the brief', () => {
    expect(parseAttemptsArgs('--on box 3 Add a CSV export')).toMatchObject({ ok: false });
    expect(parseAttemptsArgs('3 --on box Add a CSV export')).toMatchObject({ ok: true, runner: 'box', brief: 'Add a CSV export', models: [null, null, null] });
    expect(parseAttemptsArgs('2 --models a,b --on box Fix it')).toMatchObject({ ok: true, runner: 'box', models: ['a', 'b'] });
    expect(parseAttemptsArgs('2 --on box --models a,b Fix it')).toMatchObject({ ok: true, runner: 'box', models: ['a', 'b'] });
    expect(parseAttemptsArgs('2 Fix it')).toMatchObject({ ok: true, runner: null });
  });

  it('knows the kept lane by its pull request, since its branch lives on the runner', () => {
    const lanes = [
      { id: 'r1', status: 'completed', createdAt: 1, attemptGroup: 'g' },
      { id: 'r2', status: 'completed', createdAt: 2, attemptGroup: 'g', prUrl: 'https://github.com/o/r/pull/3' },
    ] as const;
    expect(keptAttempt(lanes as never)?.id).toBe('r2');
  });
});
