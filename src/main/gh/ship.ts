import { branchSlug } from '../git/branch-name';
import { scanStagedDiffForSecrets } from '../tools/diff-scan';

/**
 * Ship — stage, commit, push, open a draft PR, in one action.
 *
 * It lived inline in the IPC handler, which is why none of the below was
 * caught: a handler wired to a live `gh` and a live repository is not a thing
 * anyone runs twice. The logic is here so it can be.
 */

export interface ShipStatus {
  current: string | null;
  staged: string[];
  created: string[];
  renamed: unknown[];
  deleted: string[];
  modified: string[];
  not_added: string[];
}

export interface ShipGit {
  status(): Promise<ShipStatus>;
  add(what: string): Promise<unknown>;
  reset(args?: string[]): Promise<unknown>;
  diff(args: string[]): Promise<string>;
  commit(message: string): Promise<{ commit: string }>;
  raw(args: string[]): Promise<string>;
  push(remote: string, branch: string, opts?: string[]): Promise<unknown>;
  checkoutLocalBranch(name: string): Promise<unknown>;
  getRemotes(): Promise<Array<{ name: string }>>;
}

export interface ShipGh {
  create(opts: {
    title: string;
    body: string;
    base?: string;
    draft?: boolean;
  }): Promise<{ url: string; number: number }>;
}

export interface ShipResult {
  branch: string;
  hash: string;
  number: number;
  url: string;
}

/**
 * The commit landed and the branch is pushed, but the PR did not open.
 *
 * Thrown rather than returned because the action did not do what was asked —
 * but a plain error would send the user to run Ship again, which commits an
 * empty tree or forks a second branch. The work that DID happen is named so
 * the only thing left to do is open the PR.
 */
export class ShipPartialError extends Error {
  constructor(
    readonly branch: string,
    readonly hash: string,
    cause: unknown
  ) {
    super(
      `Committed and pushed \`${branch}\`, but opening the pull request failed: ${
        cause instanceof Error ? cause.message : String(cause)
      }\nThe work is safe on the remote — open the PR from GitHub, or run Ship again after fixing gh.`
    );
    this.name = 'ShipPartialError';
  }
}

/**
 * The branch a PR should target.
 *
 * `origin/HEAD` is the remote's own answer and costs no network call. The
 * main/master guess behind it is what this used to do ALONE, which shipped
 * straight onto `develop` or `trunk` in any repository that names its default
 * branch anything else.
 */
export async function resolveDefaultBranch(git: ShipGit): Promise<string | null> {
  try {
    const symref = (await git.raw(['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'])).trim();
    const name = symref.replace(/^origin\//, '');
    if (name) return name;
  } catch {
    /* no origin/HEAD — fall through to the guess */
  }
  try {
    const branches = await git.raw(['branch', '--list', 'main', 'master']);
    if (/\bmain\b/.test(branches)) return 'main';
    if (/\bmaster\b/.test(branches)) return 'master';
  } catch {
    /* not a repository, which the caller already refused */
  }
  return null;
}

function hasStagedWork(s: ShipStatus): boolean {
  return (
    s.staged.length > 0 ||
    s.created.length > 0 ||
    s.renamed.length > 0 ||
    s.deleted.length > 0
  );
}

function hasAnyWork(s: ShipStatus): boolean {
  return hasStagedWork(s) || s.modified.length > 0 || s.not_added.length > 0;
}

export async function shipChanges(
  git: ShipGit,
  gh: ShipGh,
  message: string
): Promise<ShipResult> {
  const trimmed = message.trim();
  if (!trimmed) throw new Error('Ship needs a commit message.');

  const before = await git.status();

  // Every refusal below happens before anything is written, because a refused
  // ship used to leave the whole working tree staged: `add -A` ran first and
  // the "nothing to ship" check ran after it.
  if (!before.current) {
    throw new Error(
      'HEAD is detached, so there is no branch to push. Check out a branch first.'
    );
  }
  if (!hasAnyWork(before)) {
    throw new Error('Nothing to ship — working tree is clean.');
  }
  const remotes = await git.getRemotes();
  if (!remotes.some((r) => r.name === 'origin')) {
    throw new Error(
      'No `origin` remote, so there is nowhere to push. Publish this repository first.'
    );
  }

  // A staged set ships exactly that, an empty one ships everything — git's own
  // rule, and the one the Changes panel states. Ship used to `add -A`
  // regardless, so a deliberately staged subset silently became the whole tree.
  const stagedByUs = !hasStagedWork(before);
  if (stagedByUs) await git.add('-A');

  const stagedDiff = await git.diff(['--cached']);
  const scan = scanStagedDiffForSecrets(stagedDiff);
  if (scan.hits.length > 0) {
    // Put the index back the way it was found. Only safe because we know we
    // are the ones who staged it.
    if (stagedByUs) await git.reset([]);
    throw new Error(scan.message);
  }

  const defaultBranch = await resolveDefaultBranch(git);
  let branch = before.current;
  let base: string | undefined;
  if (defaultBranch && before.current === defaultBranch) {
    branch = `vellum/${branchSlug(trimmed)}`;
    await git.checkoutLocalBranch(branch);
    base = defaultBranch;
  }

  const commit = await git.commit(trimmed);

  // The files of the PR, not the files of the last commit: a branch that
  // already carried three commits listed only the third.
  let filesBlock = '';
  try {
    const range = base ? `${base}...HEAD` : 'HEAD~1';
    const files = (await git.raw(['diff', '--name-only', range])).trim();
    if (files) {
      filesBlock = `\n\n## Files\n${files
        .split('\n')
        .map((f) => `- ${f}`)
        .join('\n')}`;
    }
  } catch {
    /* first commit in a repo has no HEAD~1 — the body just omits the list */
  }

  await git.push('origin', branch, ['--set-upstream']);

  try {
    const pr = await gh.create({
      title: trimmed.split('\n')[0]!.slice(0, 72),
      body: `Shipped from Vellum Code.${filesBlock}`,
      draft: true,
      ...(base ? { base } : {})
    });
    return { branch, hash: commit.commit, number: pr.number, url: pr.url };
  } catch (err) {
    throw new ShipPartialError(branch, commit.commit, err);
  }
}
