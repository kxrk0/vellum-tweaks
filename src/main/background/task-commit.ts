import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/**
 * A fleet task's work, committed onto its own branch.
 *
 * The task agent edits files in its worktree and nothing ever committed them,
 * so the branch stayed at its base: Merge merged nothing and then removed the
 * worktree with `--force` — the task's changes were deleted — and Create PR
 * had no commits to open a pull request from. The harness commits instead of
 * asking the model to, because a model that forgets is the common case, and
 * the task row's buttons must mean the same thing whichever model ran.
 */

/** `git commit` runs the project's own hooks (lint-staged, tests), which are
 *  the project's call to make and can take a while; the same ceiling the
 *  env.yaml setup commands get. */
export const TASK_COMMIT_TIMEOUT_MS = 120_000;
/** git's own convention for a subject line. */
const SUBJECT_MAX = 72;
/** The body is the task's completion summary; a review reads the diff. */
const BODY_MAX = 4_000;

/** The first line of the brief, cut on a word boundary — what the task was
 *  asked to do, which is what `git log` should say. */
export function taskCommitSubject(prompt: string): string {
  const first = prompt.split('\n').map((l) => l.trim()).find((l) => l.length > 0) ?? '';
  if (!first) return 'Vellum background task';
  if (first.length <= SUBJECT_MAX) return first;
  const cut = first.slice(0, SUBJECT_MAX - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > SUBJECT_MAX / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

export function taskCommitBody(result: string | undefined, taskId: string): string {
  const summary = (result ?? '').trim();
  const trimmed = summary.length > BODY_MAX ? `${summary.slice(0, BODY_MAX)}\n[summary truncated]` : summary;
  return [trimmed, `Vellum task ${taskId.slice(0, 8)}`].filter(Boolean).join('\n\n');
}

export type TaskCommitOutcome =
  | { kind: 'committed'; files: number }
  | { kind: 'clean' }
  | { kind: 'failed'; reason: string };

function gitFailure(err: unknown): string {
  const e = err as { killed?: boolean; stderr?: string; stdout?: string; message?: string };
  if (e.killed) return `git took longer than ${TASK_COMMIT_TIMEOUT_MS / 1000}s (a commit hook may be hanging).`;
  const text = `${e.stderr ?? ''}\n${e.stdout ?? ''}`.trim() || e.message || String(err);
  return text.split('\n').map((l) => l.trim()).filter(Boolean).slice(-3).join(' ');
}

/**
 * Stage and commit everything the task left in `worktreePath`. Clean is not
 * an error — a task may have had nothing to change — and a failure says what
 * git said, so the row can show it and the worktree is kept.
 */
export async function commitTaskWork(
  worktreePath: string,
  subject: string,
  body: string
): Promise<TaskCommitOutcome> {
  const git = (args: string[]) => execFileAsync('git', args, { cwd: worktreePath, timeout: TASK_COMMIT_TIMEOUT_MS });
  try {
    const { stdout } = await git(['status', '--porcelain']);
    const files = stdout.split('\n').filter((l) => l.trim().length > 0).length;
    if (files === 0) return { kind: 'clean' };
    await git(['add', '-A']);
    await git(['commit', '-m', subject, '-m', body]);
    return { kind: 'committed', files };
  } catch (err) {
    return { kind: 'failed', reason: gitFailure(err) };
  }
}
