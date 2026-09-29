import type { TaskCheck } from '@shared/types';
import { taskCommitSubject } from './task-commit';

/**
 * The pull request a fleet task opens, written for the person reviewing it on
 * GitHub, who has not seen the task: what it was asked, what it says it did,
 * which files moved, and what the project's checks said. It used to be titled
 * `vellum/bg-<id>: background task` with the first 200 characters of the
 * brief as its body — a title that names the tool instead of the change.
 */

/** Files listed by name; past this the count says the rest. */
const MAX_FILES_LISTED = 50;
/** The brief is quoted, not reproduced — a pasted document stays in the task. */
const MAX_BRIEF_CHARS = 1_500;
/** The whole body is passed as one argv entry; Windows caps a command line at
 *  32 767 characters, and a review reads the diff, not the description. */
const MAX_BODY_CHARS = 8_000;

export function taskPrTitle(prompt: string): string {
  return taskCommitSubject(prompt);
}

/** The check in words for someone on GitHub, who cannot see the task row. */
export function prCheckLine(check: TaskCheck | undefined): string {
  if (!check) return 'Not checked.';
  switch (check.status) {
    case 'running':
      return 'Checks were still running when this was opened.';
    case 'pass':
      return `Passed in the task's worktree: ${check.stages.join(', ')}.`;
    case 'fail':
      return `**${check.stage} fails** in the task's worktree${check.errorCount ? ` (${check.errorCount} errors)` : ''}.`;
    case 'skipped':
      return `Not checked: ${check.reason}.`;
  }
}

export function taskPrBody(input: {
  taskId: string;
  prompt: string;
  result: string | undefined;
  /** Null when git could not list them. */
  files: readonly string[] | null;
  check: TaskCheck | undefined;
  /** The issue the task was dispatched from; merging the PR closes it. */
  closesIssue?: number;
}): string {
  const brief = input.prompt.trim();
  const quoted = (brief.length > MAX_BRIEF_CHARS ? `${brief.slice(0, MAX_BRIEF_CHARS)}…` : brief)
    .split('\n')
    .map((l) => `> ${l}`)
    .join('\n');
  const files = input.files ?? [];
  const listed = files.slice(0, MAX_FILES_LISTED).map((f) => `- \`${f}\``);
  if (files.length > MAX_FILES_LISTED) listed.push(`- …and ${files.length - MAX_FILES_LISTED} more`);
  const sections = [
    ...(input.closesIssue ? [`Closes #${input.closesIssue}`] : []),
    '## What it did',
    input.result?.trim() || 'The task finished without a summary of its own.',
    '## Asked',
    quoted || '> (no brief)',
    input.files ? `## Changed files (${files.length})` : '## Changed files',
    input.files ? (listed.length > 0 ? listed.join('\n') : 'None.') : 'Could not be listed — see the diff.',
    '## Checks',
    prCheckLine(input.check),
    '---',
    `Opened by Vellum from background task \`${input.taskId.slice(0, 8)}\`.`,
  ];
  const body = sections.join('\n\n');
  return body.length > MAX_BODY_CHARS ? `${body.slice(0, MAX_BODY_CHARS)}\n\n[description truncated]` : body;
}
