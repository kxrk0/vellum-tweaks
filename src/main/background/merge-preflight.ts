import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/**
 * Whether a task's branch merges cleanly into the user's branch — asked
 * WITHOUT touching their tree. `git merge` would find out by writing conflict
 * markers into their files and leaving the repository mid-merge; `git
 * merge-tree --write-tree` (git 2.38+) does the same three-way merge in the
 * object store and names the files it could not resolve.
 */

/** A merge of two local branches; this is the hang ceiling, not a duration. */
const PREFLIGHT_TIMEOUT_MS = 30_000;

const git = (root: string, args: string[]) =>
  execFileAsync('git', args, { cwd: root, timeout: PREFLIGHT_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024 });

/** `--name-only --no-messages` output: the tree id, then one conflicted path per line. */
export function parseMergeTreeConflicts(stdout: string): string[] {
  return [...new Set(stdout.split(/\r?\n/).slice(1).map((l) => l.trim()).filter(Boolean))];
}

/**
 * The files merging `branch` into HEAD would leave in conflict; empty when it
 * merges cleanly. Rejects when git cannot answer (too old for `merge-tree
 * --write-tree`, a branch that is gone) — that is not the same as "clean".
 */
export async function mergeConflicts(root: string, branch: string): Promise<string[]> {
  try {
    await git(root, ['merge-tree', '--write-tree', '--name-only', '--no-messages', 'HEAD', branch]);
    return [];
  } catch (err) {
    const e = err as { code?: unknown; stdout?: string; stderr?: string; message?: string };
    // Exit 1 is merge-tree's own answer: it merged, with conflicts.
    if (e.code === 1 && typeof e.stdout === 'string') return parseMergeTreeConflicts(e.stdout);
    throw new Error(`git could not check ${branch} for conflicts: ${(e.stderr ?? '').trim() || e.message || String(err)}`);
  }
}

/** The branch a merge would land on, as the user would name it. */
export async function currentBranch(root: string): Promise<string> {
  const { stdout } = await git(root, ['rev-parse', '--abbrev-ref', 'HEAD']);
  const name = stdout.trim();
  if (name && name !== 'HEAD') return name;
  return (await git(root, ['rev-parse', '--short', 'HEAD'])).stdout.trim();
}

/** A merge of the user's own is in progress: starting ours would stack on it,
 *  and undoing ours would undo theirs. */
export async function mergeInProgress(root: string): Promise<boolean> {
  try {
    await git(root, ['rev-parse', '-q', '--verify', 'MERGE_HEAD']);
    return true;
  } catch {
    return false;
  }
}
