import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/**
 * A task's changes written into the user's working tree, uncommitted —
 * Codex's Apply. Merge lands the task as a commit of its own; this hands
 * the user the change to read in the Changes panel, edit, and commit as
 * theirs. Nothing is staged, and a patch that would not apply cleanly is
 * refused before a byte is written.
 */

/** A diff and an apply over local objects; this is the hang ceiling. */
const APPLY_GIT_TIMEOUT_MS = 60_000;

const git = (root: string, args: string[]) =>
  execFileAsync('git', args, { cwd: root, timeout: APPLY_GIT_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024 });

function gitReason(err: unknown): string {
  const e = err as { stderr?: string; message?: string };
  const text = (e.stderr ?? '').trim() || e.message || String(err);
  return text.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 3).join(' ');
}

/**
 * Writes what `rev` changed since it left HEAD's history into `root`'s tree —
 * all of it, or only `only`: paths the diff names, each passed to git as a
 * literal pathspec so a path can never be read as `:(exclude)` or a glob.
 */
export async function applyToTree(root: string, rev: string, only?: readonly string[]): Promise<{ files: number; total: number }> {
  const range = `HEAD...${rev}`;
  const { stdout: names } = await git(root, ['diff', '--name-only', range]);
  const changed = names.split(/\r?\n/).filter(Boolean);
  if (changed.length === 0) throw new Error('The task changed nothing that your branch does not already have.');
  const unknown = (only ?? []).filter((p) => !changed.includes(p));
  if (unknown.length > 0) throw new Error(`The task did not change ${unknown.join(', ')}, so it cannot be applied from it.`);
  if (only && only.length === 0) throw new Error('Choose at least one file to apply.');
  const pathspec = only ? ['--', ...only.map((p) => `:(literal)${p}`)] : [];
  const files = only ? only.length : changed.length;

  const patch = path.join(os.tmpdir(), `vellum-apply-${randomUUID()}.patch`);
  try {
    // `--binary` so an image or a font comes across too; the patch is a file
    // because a pipe is where Windows mangles bytes.
    const { stdout } = await git(root, ['diff', '--binary', range, ...pathspec]);
    await fs.writeFile(patch, stdout);
    try {
      await git(root, ['apply', '--check', patch]);
    } catch (err) {
      throw new Error(
        `Its changes do not apply cleanly to your tree, so nothing was written — merge it, or let it resolve the conflict first. (git: ${gitReason(err)})`
      );
    }
    await git(root, ['apply', patch]);
    return { files, total: changed.length };
  } finally {
    await fs.rm(patch, { force: true });
  }
}
