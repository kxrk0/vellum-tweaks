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
 */
export function buildPrReviewPrompt(prNumber: number): string {
  const n = String(prNumber);
  return [
    `Review GitHub pull request #${n} as a senior engineer. Every GitHub step below runs through \`execute_command\` with the \`gh\` CLI; there is no separate GitHub tool.`,
    '',
    `1. Read what it claims and what it changes: \`gh pr view ${n} --json title,body,author,baseRefName,headRefName,files\`, then \`gh pr diff ${n}\`.`,
    `2. When a hunk's surroundings matter, read the file as the pull request has it, not as the working tree does: run \`git fetch origin pull/${n}/head\` once, then \`git show FETCH_HEAD:<path>\`. Do not check the branch out — the working tree is the user's.`,
    '3. Analyse across correctness (bugs, edge cases, races), security, performance, API and contract breaks, and missing test coverage. Style only when it changes meaning.',
    '4. Report findings as a list, each as `file:line — [blocker|major|minor] issue — suggested fix`. No praise; an empty list is a valid outcome.',
    '5. End with a verdict — approve, comment or request-changes — and one sentence of rationale.',
    `6. Then ask with \`ask_followup_question\` whether to post the review on GitHub. Only if the user says yes, post it: \`gh pr review ${n} --approve\` (or \`--comment\`, \`--request-changes\`) \`--body-file -\`, with the markdown review on standard input.`,
  ].join('\n');
}
