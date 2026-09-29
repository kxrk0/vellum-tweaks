import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/**
 * One branch carried between two clones of a repository as a `git bundle`:
 * the runner packs the commits a task made, the desktop fetches them into its
 * own checkout. No remote is involved, so a task's work reaches this machine
 * without GitHub, a push, or a pull request.
 */

/** Bundling and fetching one branch is local disk work; this is the hang ceiling. */
const BUNDLE_GIT_TIMEOUT_MS = 60_000;
/** A task's commits are source changes; a bundle past this carries something a
 *  pull request should carry instead (build output, a vendored tree). */
export const MAX_BRANCH_BUNDLE_BYTES = 64 * 1024 * 1024;

function gitReason(err: unknown): string {
  const e = err as { killed?: boolean; stderr?: string; message?: string };
  if (e.killed) return `git took longer than ${BUNDLE_GIT_TIMEOUT_MS / 1000}s.`;
  const text = (e.stderr ?? '').trim() || e.message || String(err);
  return text.split('\n').map((l) => l.trim()).filter(Boolean).slice(-2).join(' ');
}

const run = (cwd: string, args: string[]) =>
  execFileAsync('git', args, { cwd, timeout: BUNDLE_GIT_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024 });

const scratchFile = (): string => path.join(os.tmpdir(), `vellum-${randomUUID()}.bundle`);

/** The commits on `branch` that `base` does not have, as bundle bytes. */
export async function createBranchBundle(root: string, branch: string, base: string): Promise<Buffer> {
  const file = scratchFile();
  try {
    try {
      await run(root, ['bundle', 'create', '-q', file, `refs/heads/${branch}`, `^${base}`]);
    } catch (err) {
      const reason = gitReason(err);
      if (/empty bundle/i.test(reason)) throw new Error(`${branch} has no commits past where it started — there is nothing to bring over.`);
      throw new Error(`git could not bundle ${branch}: ${reason}`);
    }
    const { size } = await fs.stat(file);
    if (size > MAX_BRANCH_BUNDLE_BYTES) {
      throw new Error(
        `${branch} bundles to ${Math.ceil(size / 1024 / 1024)} MB, over the ${MAX_BRANCH_BUNDLE_BYTES / 1024 / 1024} MB a runner sends — open a pull request from it instead.`
      );
    }
    return await fs.readFile(file);
  } finally {
    await fs.rm(file, { force: true });
  }
}

/**
 * Writes `sourceRef` from a bundle into `root` as `destRef`. A branch is never
 * forced: git moves it only forward and never the checked-out one, and its
 * refusal is the answer. `force` is for a scratch ref of our own under
 * `refs/vellum/`, which is rewritten on every look.
 */
export async function importBranchBundle(
  root: string,
  bytes: Uint8Array,
  sourceRef: string,
  destRef: string,
  opts: { force?: boolean } = {}
): Promise<{ commits: number }> {
  if (opts.force && !destRef.startsWith('refs/vellum/')) throw new Error(`Refusing to force ${destRef}: only refs/vellum/ is ours to rewrite.`);
  const file = scratchFile();
  await fs.writeFile(file, bytes);
  try {
    try {
      await run(root, ['bundle', 'verify', '-q', file]);
    } catch (err) {
      throw new Error(
        `This repository does not have the commit the task started from, so its branch cannot be brought over — pull, then try again. (git: ${gitReason(err)})`
      );
    }
    try {
      await run(root, ['fetch', '--no-tags', '-q', file, `${opts.force ? '+' : ''}${sourceRef}:${destRef}`]);
    } catch (err) {
      throw new Error(`git would not write ${destRef.replace(/^refs\/heads\//, '')}: ${gitReason(err)}`);
    }
    const { stdout } = await run(root, ['rev-list', '--count', `HEAD..${destRef}`]);
    return { commits: Number(stdout.trim()) || 0 };
  } finally {
    await fs.rm(file, { force: true });
  }
}
