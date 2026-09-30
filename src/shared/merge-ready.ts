import type { BackgroundTaskSummary } from './types';

/**
 * A task that can be merged without asking anything first: finished with a
 * branch, its checks and done-when lines not red, no conflict known, and not
 * one that lands another way — a pull-request fix is pushed, an attempt is
 * kept, a plan step merges with its plan, a review changes nothing. The
 * Tasks header counts these and main merges exactly these.
 */
export function readyToMerge(t: Pick<BackgroundTaskSummary, 'status' | 'branch' | 'pullRequest' | 'attemptGroup' | 'planId' | 'reviewOnly' | 'landed' | 'discarded' | 'retried' | 'conflicts' | 'check' | 'acceptance'>): boolean {
  if (t.status !== 'completed' || !t.branch) return false;
  if (t.pullRequest || t.attemptGroup || t.planId || t.reviewOnly) return false;
  if (t.landed || t.discarded || t.retried || t.conflicts) return false;
  if (t.check?.status === 'fail' || t.check?.status === 'running') return false;
  return !(t.acceptance ?? []).some((r) => r.status !== 'pass');
}
