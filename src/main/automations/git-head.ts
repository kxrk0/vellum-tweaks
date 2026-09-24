import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/** Two local git reads; a repository that takes longer is not answering. */
const GIT_HEAD_TIMEOUT_MS = 10_000;

/**
 * The branch and commit the bound repository is on, for `on-commit`. Null
 * when the folder is not a repository or git does not answer. A detached HEAD
 * reports `HEAD` as its branch, so moving between detached commits still
 * reads as the same "branch" moving — which is what a rebase in progress is.
 */
export async function gitHeadOf(root: string): Promise<{ branch: string; sha: string } | null> {
  try {
    const [sha, branch] = await Promise.all([
      execFileAsync('git', ['rev-parse', 'HEAD'], { cwd: root, timeout: GIT_HEAD_TIMEOUT_MS }).then((r) => r.stdout.trim()),
      execFileAsync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: root, timeout: GIT_HEAD_TIMEOUT_MS }).then((r) =>
        r.stdout.trim()
      ),
    ]);
    return sha ? { branch: branch || 'HEAD', sha } : null;
  } catch {
    // Not a repository, no commits yet, or git missing: nothing to watch.
    return null;
  }
}
