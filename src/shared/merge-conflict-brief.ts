/**
 * The follow-up that hands a merge conflict back to the task that caused it:
 * it merges the user's branch into its own, in its own worktree, and resolves
 * the conflicts there — so the user's tree never holds a conflict marker and
 * Merge is clean afterwards.
 */
export function buildConflictResolvePrompt(base: string, files: readonly string[]): string {
  return [
    `Merge \`${base}\` into this branch and resolve the conflicts.`,
    '',
    `\`${base}\` moved on while you worked, and merging this branch into it would conflict in:`,
    ...files.map((f) => `- ${f}`),
    '',
    `1. Run \`git merge ${base}\` here, in this worktree. Do not touch any other checkout.`,
    `2. In each conflicted file, keep what \`${base}\` changed AND what this task changed; read both sides before choosing, and never resolve by taking one side wholesale unless the other is truly obsolete.`,
    '3. Remove every conflict marker, run the project\'s checks, and make them pass.',
    '4. Conclude the merge with `git commit --no-edit`.',
    '5. Finish with `attempt_completion`: which files conflicted and how each was resolved.',
  ].join('\n');
}
