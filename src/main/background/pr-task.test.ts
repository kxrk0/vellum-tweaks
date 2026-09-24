import { describe, it, expect } from 'vitest';
import { isPullRequestNumber, prFetchArgs, prHeadRef, diffBaseFor, pushPlanFor, prTaskMergeRefusal } from './pr-task';

describe('a pull-request fix task', () => {
  it('fetches the PR head into a ref of its own, forced, and never into a branch', () => {
    expect(prFetchArgs(42)).toEqual(['fetch', 'origin', '+pull/42/head:refs/vellum/pr/42']);
    expect(prHeadRef(42).startsWith('refs/heads/')).toBe(false);
  });

  it('measures its diff against the PR head, and any other task against HEAD', () => {
    expect(diffBaseFor({ pullRequest: 42 })).toBe('refs/vellum/pr/42');
    expect(diffBaseFor({})).toBe('HEAD');
  });

  it('pushes to the PR branch without force', () => {
    expect(pushPlanFor(42, 'vellum/ab12cd34', { headRefName: 'feat/loader', isCrossRepository: false })).toEqual({
      ok: true,
      args: ['push', 'origin', 'vellum/ab12cd34:refs/heads/feat/loader'],
      target: 'feat/loader',
    });
    const plan = pushPlanFor(42, 'b', { headRefName: 'x', isCrossRepository: false });
    expect(plan.ok && plan.args.some((a) => a === '--force' || a === '-f' || a.startsWith('+'))).toBe(false);
  });

  it('refuses a PR from a fork, and a branch name git would misread', () => {
    expect(pushPlanFor(42, 'b', { headRefName: 'main', isCrossRepository: true })).toMatchObject({ ok: false });
    for (const bad of ['', '--delete', 'a:b', 'a b', 'x~1', undefined]) {
      expect(pushPlanFor(42, 'b', { headRefName: bad, isCrossRepository: false }).ok).toBe(false);
    }
  });

  it('takes only a positive integer for a PR number', () => {
    expect(isPullRequestNumber(7)).toBe(true);
    for (const bad of [0, -1, 1.5, '7', NaN, Infinity, null]) expect(isPullRequestNumber(bad)).toBe(false);
  });

  it('says why it is not merged here', () => {
    expect(prTaskMergeRefusal(42)).toMatch(/#42.*push it to the pull request/s);
  });
});
