/**
 * A fleet task that fixes a pull request (`/fix-pr N`).
 *
 * It runs in a worktree cut from the PR's head — fetched into a ref of our
 * own, so nothing the user has checked out moves — on a branch of its own.
 * Three things about such a task differ from any other, and each is a
 * function here so the manager and its tests say it once:
 *
 *   its diff is against the PR head, not the user's HEAD, or the review
 *   overlay would show the whole pull request as the task's work;
 *
 *   it is never merged into the user's branch (that would merge the PR too)
 *   and never opens a PR of its own — it is pushed to the PR's branch;
 *
 *   that push is refused for a PR from a fork, where the branch is not ours
 *   to push to.
 */

/** Git and gh calls that go over the network: a fetch of one PR head, one
 *  push, one `gh pr view`. Long enough for a slow link, short enough that a
 *  hung remote fails the action instead of the app. */
export const GIT_NETWORK_TIMEOUT_MS = 60_000;

/** A PR number is a positive integer; anything else never reaches git. */
export function isPullRequestNumber(n: unknown): n is number {
  return typeof n === 'number' && Number.isInteger(n) && n > 0 && n < 1_000_000_000;
}

/** Where the PR head is fetched to: our namespace, never a branch. */
export function prHeadRef(n: number): string {
  return `refs/vellum/pr/${n}`;
}

/** `git fetch` arguments that bring the PR head into `prHeadRef`, forced so a
 *  PR that was pushed to since the last fetch is taken as it is now. */
export function prFetchArgs(n: number): string[] {
  return ['fetch', 'origin', `+pull/${n}/head:${prHeadRef(n)}`];
}

/** What a task's diff is measured against. */
export function diffBaseFor(task: { pullRequest?: number }): string {
  return task.pullRequest ? prHeadRef(task.pullRequest) : 'HEAD';
}

/** Why a PR-fix task is not merged or turned into a PR of its own. */
export function prTaskMergeRefusal(n: number): string {
  return (
    `This task fixed pull request #${n}. Merging it here would merge the whole pull request into your branch — ` +
    `push it to the pull request instead.`
  );
}

export type PushPlan = { ok: true; args: string[]; target: string } | { ok: false; reason: string };

/**
 * The push that puts a PR-fix task's commits on the PR, from what
 * `gh pr view --json headRefName,isCrossRepository` said. Never forced: if
 * the PR moved since the task started, the push is rejected and the user is
 * told to follow up, rather than having someone's commits overwritten.
 */
export function pushPlanFor(
  n: number,
  branch: string,
  view: { headRefName?: unknown; isCrossRepository?: unknown }
): PushPlan {
  if (view.isCrossRepository === true) {
    return {
      ok: false,
      reason: `Pull request #${n} comes from a fork, so its branch is not in this repository to push to. Suggest the changes on the pull request instead.`,
    };
  }
  const head = typeof view.headRefName === 'string' ? view.headRefName.trim() : '';
  // A ref name git would read as an option or a refspec is not one to push to.
  if (!head || head.startsWith('-') || /[\s:^~?*[\\]/.test(head)) {
    return { ok: false, reason: `GitHub did not name a branch for pull request #${n} that can be pushed to.` };
  }
  return { ok: true, args: ['push', 'origin', `${branch}:refs/heads/${head}`], target: head };
}
