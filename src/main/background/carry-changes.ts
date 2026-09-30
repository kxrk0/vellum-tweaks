import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/**
 * The user's uncommitted work, carried into a task's fresh worktree so the
 * task continues it instead of starting from the last commit: the tracked
 * changes as a binary patch, the untracked files copied. The user's tree is
 * not touched. Anything that cannot come across whole fails the task rather
 * than let it start on half of it.
 */

/** A diff and an apply over local objects; this is the hang ceiling. */
const CARRY_GIT_TIMEOUT_MS = 60_000;
/** Untracked files past these are a build folder nobody ignored, not work. */
export const MAX_CARRIED_UNTRACKED = 500;
export const MAX_CARRIED_BYTES = 20 * 1024 * 1024;

const git = (cwd: string, args: string[]) =>
  execFileAsync('git', args, { cwd, timeout: CARRY_GIT_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024 });

function gitReason(err: unknown): string {
  const e = err as { stderr?: string; message?: string };
  return ((e.stderr ?? '').trim() || e.message || String(err)).split('\n').filter(Boolean).slice(-2).join(' ');
}

export async function carryWorkingChanges(root: string, worktree: string): Promise<{ files: number }> {
  const { stdout: patchText } = await git(root, ['diff', '--binary', 'HEAD']);
  const { stdout: tracked } = await git(root, ['diff', '--name-only', 'HEAD']);
  const { stdout: others } = await git(root, ['ls-files', '--others', '--exclude-standard', '-z']);
  const untracked = others.split('\0').filter(Boolean);
  if (untracked.length > MAX_CARRIED_UNTRACKED) {
    throw new Error(`Your tree has ${untracked.length} untracked files — more than ${MAX_CARRIED_UNTRACKED}, which looks like output .gitignore misses. Ignore it or commit what matters, then try again.`);
  }
  let bytes = 0;
  for (const p of untracked) bytes += (await fs.stat(path.join(root, p))).size;
  if (bytes > MAX_CARRIED_BYTES) {
    throw new Error(`Your untracked files come to ${Math.ceil(bytes / 1024 / 1024)} MB, over the ${MAX_CARRIED_BYTES / 1024 / 1024} MB a task carries.`);
  }

  if (patchText.trim()) {
    const patch = path.join(os.tmpdir(), `vellum-carry-${randomUUID()}.patch`);
    try {
      await fs.writeFile(patch, patchText);
      await git(worktree, ['apply', patch]);
    } catch (err) {
      throw new Error(`Your uncommitted changes would not apply in the task's worktree: ${gitReason(err)}`);
    } finally {
      await fs.rm(patch, { force: true });
    }
  }
  for (const p of untracked) {
    const to = path.join(worktree, p);
    await fs.mkdir(path.dirname(to), { recursive: true });
    await fs.copyFile(path.join(root, p), to);
  }
  return { files: tracked.split(/\r?\n/).filter(Boolean).length + untracked.length };
}
