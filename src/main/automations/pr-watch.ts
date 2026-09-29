import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { CHECK_FIELDS, checksOutputIsUsable, parseCheckRuns } from '../gh/check-parse';
import { formatPrFeedback, prFeedbackArgs, GIT_NETWORK_TIMEOUT_MS } from '../background/pr-task';

const execFileAsync = promisify(execFile);

/**
 * What the PR automations watch: the user's own open pull requests in the
 * bound repository, and on each one whether its checks are red and whether
 * reviewers left feedback nobody has answered.
 *
 * Each finding is a SIGNAL with a key that names the state it saw — the head
 * commit for red checks, a hash of the feedback for a review — so the
 * scheduler fires once per state: a new push, or a new comment, is a new
 * key; the same red run seen again on the next poll is not.
 */

/** gh is an API call per PR per poll; a PR does not change faster than this. */
export const PR_POLL_MS = 5 * 60_000;
/** More open PRs than this and the poll is a crawl. */
export const MAX_WATCHED_PRS = 30;

export interface WatchedPr {
  number: number;
  headSha: string;
  /** A PR from a fork: its branch is not ours to push to, so it is not fixed. */
  crossRepository: boolean;
}

export interface PrSignal {
  number: number;
  /** The state this signal saw; a signal whose key was already handled is not new. */
  key: string;
  /** What fired it, in the brief's words. */
  context: string;
  fixChecks: boolean;
}

export function openPrListArgs(): string[] {
  return ['pr', 'list', '--author', '@me', '--state', 'open', '--json', 'number,headRefOid,isCrossRepository', '--limit', String(MAX_WATCHED_PRS)];
}

export function parsePrList(stdout: string): WatchedPr[] {
  let raw: unknown;
  try {
    raw = JSON.parse(stdout);
  } catch {
    return [];
  }
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item): WatchedPr[] => {
    const o = item as Record<string, unknown>;
    if (typeof o?.number !== 'number' || typeof o.headRefOid !== 'string' || !o.headRefOid) return [];
    return [{ number: o.number, headSha: o.headRefOid, crossRepository: o.isCrossRepository === true }];
  });
}

export function checksSignal(pr: WatchedPr, failing: readonly string[]): PrSignal | null {
  if (failing.length === 0) return null;
  return {
    number: pr.number,
    // Per head commit: the same red run is the same state until someone pushes.
    key: `checks:${pr.headSha}`,
    context: `Triggered by failing checks on pull request #${pr.number} at ${pr.headSha.slice(0, 10)}: ${failing.join(', ')}.`,
    fixChecks: true,
  };
}

export function reviewSignal(pr: WatchedPr, feedback: string | null): PrSignal | null {
  if (!feedback) return null;
  const digest = createHash('sha256').update(feedback).digest('hex').slice(0, 16);
  return {
    number: pr.number,
    key: `review:${digest}`,
    context: `Triggered by unanswered review feedback on pull request #${pr.number}.`,
    fixChecks: false,
  };
}

export interface PullRequestWatch {
  /** Null when gh could not answer — not "no pull requests". */
  openPullRequests(root: string): Promise<WatchedPr[] | null>;
  failingChecks(root: string, n: number): Promise<string[] | null>;
  reviewFeedback(root: string, n: number): Promise<string | null>;
}

/** The gh-backed watch the desktop uses. Every call is bounded. */
export const ghPullRequestWatch: PullRequestWatch = {
  async openPullRequests(root) {
    try {
      const { stdout } = await execFileAsync('gh', openPrListArgs(), { cwd: root, timeout: GIT_NETWORK_TIMEOUT_MS });
      return parsePrList(stdout);
    } catch {
      // Not a GitHub repository, gh missing or signed out: nothing to watch,
      // and the automation's row says it never ran.
      return null;
    }
  },
  async failingChecks(root, n) {
    let stdout: string;
    try {
      stdout = (await execFileAsync('gh', ['pr', 'checks', String(n), '--json', CHECK_FIELDS], { cwd: root, timeout: GIT_NETWORK_TIMEOUT_MS })).stdout;
    } catch (err) {
      // `gh pr checks` exits 1 exactly when a check failed; its answer is on stdout.
      const partial = (err as { stdout?: string }).stdout;
      if (!checksOutputIsUsable(partial)) return null;
      stdout = partial!;
    }
    return parseCheckRuns(stdout).filter((r) => r.bucket === 'fail').map((r) => r.name);
  },
  async reviewFeedback(root, n) {
    try {
      const { stdout } = await execFileAsync('gh', prFeedbackArgs(n), { cwd: root, timeout: GIT_NETWORK_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024 });
      return formatPrFeedback(JSON.parse(stdout));
    } catch {
      return null;
    }
  },
};
