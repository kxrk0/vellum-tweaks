/**
 * The pull-request review brief: what the agent is told when `/review-pr` runs
 * or the PR panel's AI Review is pressed. One brief, one path — the review
 * happens in the conversation, where every call it makes is a row the user can
 * open, and it is posted only after the user says so.
 *
 * Every GitHub step goes through `execute_command`. There is no GitHub tool in
 * the registry, and a brief that named one (it once said `gh_pr_view`,
 * `gh_pr_diff` and `gh_pr_review`) sent the model after calls that could only
 * come back "Unknown tool". `pr-review-brief.test.ts` holds every tool this text
 * names against the registry.
 *
 * The project's own standards live in `.vellum/review-rules.md` — one line per
 * rule, written by the user or, with their yes, by a review that found the
 * same thing twice. It is read by the review only, not injected into every
 * turn the way `.vellum/rules/` is: a review convention is not an instruction
 * for writing code.
 */

/** The review standards file. Its path is named in both briefs. */
export const REVIEW_RULES_PATH = '.vellum/review-rules.md';
export function buildPrReviewPrompt(prNumber: number): string {
  const n = String(prNumber);
  return [
    `Review GitHub pull request #${n} as a senior engineer. Every GitHub step below runs through \`execute_command\` with the \`gh\` CLI; there is no separate GitHub tool.`,
    '',
    `0. If \`${REVIEW_RULES_PATH}\` exists, read it with \`read_file\` first: it is this project's review standards. Apply every rule in it, and when a finding comes from one, say which.`,
    `1. Read what it claims and what it changes: \`gh pr view ${n} --json title,body,author,baseRefName,headRefName,files\`, then \`gh pr diff ${n}\`.`,
    `2. When a hunk's surroundings matter, read the file as the pull request has it, not as the working tree does: run \`git fetch origin pull/${n}/head\` once, then \`git show FETCH_HEAD:<path>\`. Do not check the branch out — the working tree is the user's.`,
    '3. Analyse across correctness (bugs, edge cases, races), security, performance, API and contract breaks, and missing test coverage. Style only when it changes meaning.',
    '4. Report findings as a list, each as `file:line — [blocker|major|minor] issue — suggested fix`. No praise; an empty list is a valid outcome.',
    '5. End with a verdict — approve, comment or request-changes — and one sentence of rationale.',
    `6. Then ask with \`ask_followup_question\` whether to post the review on GitHub. Only if the user says yes, post it: \`gh pr review ${n} --approve\` (or \`--comment\`, \`--request-changes\`) \`--body-file -\`, with the markdown review on standard input.`,
    `7. If a finding is one this project will meet again — a convention it keeps, a trap it has fallen into — ask with \`ask_followup_question\` whether to add it to \`${REVIEW_RULES_PATH}\` as one line. Write it with \`write_to_file\` or \`replace_in_file\` only if the user says yes.`,
    `8. Close by telling the user that \`/fix-pr ${n}\` fixes the blocker and major findings in an isolated worktree on the pull request's head.`,
  ].join('\n');
}

/**
 * The brief for a `/fix-pr` fleet task. It runs in a worktree cut from the
 * PR head (background/pr-task.ts), so its edits land on a branch of its own
 * and the user's checkout never moves. `findings` is the review the user just
 * read in their chat; without one, the task reviews first.
 *
 * It commits and does not push: pushing publishes, and that is the user's
 * click on the finished task, not the agent's.
 */
export function buildPrFixPrompt(prNumber: number, findings: string | null): string {
  const n = String(prNumber);
  const source = findings
    ? ['Fix the findings from this review of it:', '', '<review>', findings.trim(), '</review>']
    : [
        'No review of it was found in the conversation, so review it first:',
        `\`gh pr view ${n} --json title,body,files\`, then \`gh pr diff ${n}\`. List the findings as \`file:line — [blocker|major|minor] issue\`, then fix them.`,
      ];
  return [
    // First line = the fleet row's title and the archived chat's.
    `Fix the review findings on pull request #${n}.`,
    '',
    `You are in an isolated git worktree checked out at the head of GitHub pull request #${n}, on a branch of your own. Every GitHub step runs through \`execute_command\` with the \`gh\` CLI.`,
    '',
    ...source,
    '',
    `1. If \`${REVIEW_RULES_PATH}\` exists, read it with \`read_file\`: the project's review standards apply to your fixes too.`,
    "2. Fix every blocker and major finding — from the review above and from reviewers' unresolved threads on GitHub when a `<github-feedback>` block follows this brief. Fix a minor one only when the fix is one obvious line. A reviewer's comment you disagree with is not fixed; say why. Read each file before you change it.",
    "3. Run the project's own checks — its tests, its typecheck — and make them pass. A finding you cannot fix without breaking something stays unfixed; say why.",
    '4. Commit each fix on its own with `git commit`, the message naming the finding it fixes.',
    '5. Do not push, do not open a pull request, and do not touch any branch but this one. The user pushes the finished task to the pull request from its row.',
    '6. Finish with `attempt_completion`: what you fixed (one line per commit), what you did not fix and why, and whether the checks pass.',
  ].join('\n');
}
