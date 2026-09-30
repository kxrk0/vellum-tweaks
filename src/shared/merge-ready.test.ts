import { describe, it, expect } from 'vitest';
import { readyToMerge } from './merge-ready';
import type { BackgroundTaskSummary } from './types';

const t = (over: Partial<BackgroundTaskSummary> = {}): BackgroundTaskSummary =>
  ({ id: 'x', prompt: 'p', mode: 'agent', status: 'completed', createdAt: 1, branch: 'vellum/x', ...over }) as BackgroundTaskSummary;

/** Only what can land without a question is merged in a batch. */
describe('readyToMerge', () => {
  it('takes a finished task with a branch and nothing red', () => {
    expect(readyToMerge(t())).toBe(true);
    expect(readyToMerge(t({ check: { status: 'pass', stages: ['typecheck'] }, acceptance: [{ command: 'npm test', status: 'pass', exitCode: 0 }] }))).toBe(true);
  });

  it('leaves anything red, unsettled, conflicting or landing another way', () => {
    for (const over of [
      { status: 'running' as const },
      { branch: undefined },
      { check: { status: 'fail' as const, stage: 'tests' as const, errorCount: 1 } },
      { check: { status: 'running' as const } },
      { acceptance: [{ command: 'npm test', status: 'fail' as const, exitCode: 1, tail: '' }] },
      { conflicts: { base: 'main', files: ['a'] } },
      { pullRequest: 7 },
      { attemptGroup: 'g' },
      { planId: 'p' },
      { reviewOnly: true },
      { landed: 'applied' as const },
      { retried: true },
    ]) {
      expect(readyToMerge(t(over)), JSON.stringify(over)).toBe(false);
    }
  });
});
