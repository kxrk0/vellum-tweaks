import { execFile } from 'node:child_process';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { promisify } from 'node:util';
import { guardPipes } from '../core/watch-guard';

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
 * What `.vellum/env.yaml`'s setup left in a worktree before the task began:
 * each changed or new file with the hash of its content then. A lockfile
 * `npm install` wrote is the setup's, not the task's, and was committed as
 * the task's work until this. Kept in the worktree's OWN git dir, so it
 * outlives a restart, is shared by follow-ups, and goes with the worktree.
 */
const FOOTPRINT_FILE = 'vellum-setup-footprint.json';

async function footprintPath(worktreePath: string): Promise<string> {
  const { stdout } = await execFileAsync('git', ['rev-parse', '--absolute-git-dir'], { cwd: worktreePath, timeout: TASK_COMMIT_TIMEOUT_MS });
  return path.join(stdout.trim(), FOOTPRINT_FILE);
}

/** Paths `git status -z` reports; a rename's first entry is its new name. */
export function porcelainPaths(z: string): string[] {
  const out: string[] = [];
  const parts = z.split('\0');
  for (let i = 0; i < parts.length; i++) {
    const entry = parts[i]!;
    if (entry.length < 4) continue;
    out.push(entry.slice(3));
    // `R`/`C` entries carry their source as the next field.
    if (entry[0] === 'R' || entry[0] === 'C') i++;
  }
  return out;
}

/** Each path's content hash, or absent for one that is not a file now. */
async function hashesOf(worktreePath: string, paths: string[]): Promise<Map<string, string>> {
  const files: string[] = [];
  for (const p of paths) {
    const stat = await fs.stat(path.join(worktreePath, p)).catch(() => null);
    if (stat?.isFile()) files.push(p);
  }
  if (files.length === 0) return new Map();
  const child = execFileAsync('git', ['hash-object', '--stdin-paths'], { cwd: worktreePath, timeout: TASK_COMMIT_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024 });
  const stdin = guardPipes(child.child, 'git hash-object').stdin;
  if (stdin?.writable) {
    stdin.end(files.join('\n') + '\n');
  }
  const hashes = (await child).stdout.split(/\r?\n/).filter(Boolean);
  // A pipe that broke answers for fewer paths than it was given: no footprint beats a wrong one.
  if (hashes.length !== files.length) throw new Error(`git hash-object answered for ${hashes.length} of ${files.length} files`);
  return new Map(files.map((f, i) => [f, hashes[i]!]));
}

async function dirtyPaths(worktreePath: string): Promise<string[]> {
  const { stdout } = await execFileAsync('git', ['status', '--porcelain', '-z', '--untracked-files=all'], {
    cwd: worktreePath,
    timeout: TASK_COMMIT_TIMEOUT_MS,
    maxBuffer: 16 * 1024 * 1024,
  });
  return porcelainPaths(stdout);
}

/** Called once setup has run and before the agent starts. Never throws: a
 *  footprint that could not be taken means setup files may be committed,
 *  which is what happened before it existed. */
export async function recordSetupFootprint(worktreePath: string): Promise<number> {
  try {
    const hashes = await hashesOf(worktreePath, await dirtyPaths(worktreePath));
    await fs.writeFile(await footprintPath(worktreePath), JSON.stringify(Object.fromEntries(hashes)));
    return hashes.size;
  } catch {
    return 0;
  }
}

async function readFootprint(worktreePath: string): Promise<Map<string, string>> {
  try {
    const raw: unknown = JSON.parse(await fs.readFile(await footprintPath(worktreePath), 'utf8'));
    return new Map(Object.entries(raw as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === 'string'));
  } catch {
    return new Map();
  }
}

/**
 * Stage and commit everything the task left in `worktreePath` — except what
 * setup left there and the task did not touch since. Clean is not an error —
 * a task may have had nothing to change — and a failure says what git said,
 * so the row can show it and the worktree is kept.
 */
export async function commitTaskWork(
  worktreePath: string,
  subject: string,
  body: string
): Promise<TaskCommitOutcome> {
  const git = (args: string[]) => execFileAsync('git', args, { cwd: worktreePath, timeout: TASK_COMMIT_TIMEOUT_MS });
  try {
    const dirty = await dirtyPaths(worktreePath);
    if (dirty.length === 0) return { kind: 'clean' };
    const footprint = await readFootprint(worktreePath);
    // Hashing that fails commits everything, as before the footprint existed.
    const now =
      footprint.size > 0
        ? await hashesOf(worktreePath, dirty.filter((p) => footprint.has(p))).catch(() => new Map<string, string>())
        : new Map<string, string>();
    const setupOnly = new Set([...now].filter(([p, h]) => footprint.get(p) === h).map(([p]) => p));
    const files = dirty.filter((p) => !setupOnly.has(p)).length;
    if (files === 0) return { kind: 'clean' };
    await git(['add', '-A']);
    if (setupOnly.size > 0) await git(['reset', '-q', '--', ...setupOnly]);
    await git(['commit', '-m', subject, '-m', body]);
    return { kind: 'committed', files };
  } catch (err) {
    return { kind: 'failed', reason: gitFailure(err) };
  }
}
