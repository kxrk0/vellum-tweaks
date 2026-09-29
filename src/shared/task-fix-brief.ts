import type { AcceptanceResult, TaskCheck } from './types';

/**
 * The follow-up that hands a task's red back to it: the check that failed in
 * its worktree and each `done:` command that did not pass, with what the
 * command printed. The follow-up carries the same `done:` lines, so the
 * harness measures it again — the model never marks its own work green.
 * Null when nothing is red.
 */

/** A failing command's printout past this is its noise, not its reason. */
const MAX_TAIL_CHARS = 4_000;

export function buildTaskFixPrompt(check: TaskCheck | undefined, acceptance: readonly AcceptanceResult[] | undefined): string | null {
  const failing = (acceptance ?? []).filter((r): r is Extract<AcceptanceResult, { status: 'fail' }> => r.status === 'fail');
  const checkFailed = check?.status === 'fail' ? check : null;
  if (!checkFailed && failing.length === 0) return null;
  return [
    'Make the work in this worktree pass',
    '',
    'Your change is here, committed on this branch, and it does not pass yet:',
    ...(checkFailed
      ? [
          `- The project's ${checkFailed.stage} check fails${checkFailed.errorCount ? ` (${checkFailed.errorCount} errors)` : ''}. Run it yourself to see them.`,
        ]
      : []),
    ...failing.flatMap((r) => [
      `- \`${r.command}\` exits ${r.exitCode ?? 'without a code'}. It printed:`,
      '```',
      r.tail.length > MAX_TAIL_CHARS ? `…${r.tail.slice(-MAX_TAIL_CHARS)}` : r.tail,
      '```',
    ]),
    '',
    'Find why and fix the cause. Do not weaken, skip or delete a test or a check to make it pass. Run each failing command again until it passes, then finish with `attempt_completion`: what was wrong and what you changed.',
  ].join('\n');
}
