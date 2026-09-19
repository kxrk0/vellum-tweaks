import type { GhCheckBucket, GhCheckRun } from '@shared/types';

/**
 * The CI checks on a pull request, in the order they are read.
 *
 * `pr.checks` had no caller anywhere in the renderer, and could not have had a
 * useful one: it asked gh for two fields that do not exist on the subcommand,
 * and read gh's exit code — which is 8 for pending and 1 for failing — as a
 * failure rather than as the answer.
 */

/** Failures first, then what is still running: the reason the tab was opened. */
const ORDER: Record<GhCheckBucket, number> = {
  fail: 0,
  pending: 1,
  cancel: 2,
  pass: 3,
  skipping: 4,
  unknown: 5
};

export function sortChecks(runs: GhCheckRun[]): GhCheckRun[] {
  return [...runs].sort((a, b) => {
    const byBucket = ORDER[a.bucket] - ORDER[b.bucket];
    return byBucket !== 0 ? byBucket : a.name.localeCompare(b.name);
  });
}

/** How long a check took, or how long it has been running. Empty when unknown. */
export function checkDuration(run: GhCheckRun, now: number = Date.now()): string {
  if (!run.startedAt) return '';
  const start = Date.parse(run.startedAt);
  if (Number.isNaN(start)) return '';
  const end = run.completedAt ? Date.parse(run.completedAt) : now;
  if (Number.isNaN(end) || end < start) return '';
  const secs = Math.round((end - start) / 1000);
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  if (mins < 60) return `${mins}m ${secs % 60}s`;
  return `${Math.floor(mins / 60)}h ${mins % 60}m`;
}
