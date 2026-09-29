import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { GIT_NETWORK_TIMEOUT_MS } from '../background/pr-task';

const execFileAsync = promisify(execFile);

/**
 * What an `issue-label` automation watches: the bound repository's open
 * issues carrying one label. Each issue is fixed once — a label is how a
 * person says "this one is for the agent", and taking it off does not undo a
 * task that already ran.
 */

/** Past this many labelled issues the poll is a crawl, and one task starts
 *  per poll anyway. */
export const MAX_WATCHED_ISSUES = 30;

export function labelledIssueArgs(label: string): string[] {
  return ['issue', 'list', '--label', label, '--state', 'open', '--json', 'number', '--limit', String(MAX_WATCHED_ISSUES)];
}

/** Oldest first: the issue waiting longest is the one taken next. */
export function parseIssueNumbers(stdout: string): number[] {
  let raw: unknown;
  try {
    raw = JSON.parse(stdout);
  } catch {
    return [];
  }
  if (!Array.isArray(raw)) return [];
  return raw
    .flatMap((item) => {
      const n = (item as { number?: unknown })?.number;
      return typeof n === 'number' && Number.isSafeInteger(n) && n > 0 ? [n] : [];
    })
    .sort((a, b) => a - b);
}

export interface IssueWatch {
  /** Null when gh could not answer — not "no issues". */
  labelledIssues(root: string, label: string): Promise<number[] | null>;
}

export const ghIssueWatch: IssueWatch = {
  async labelledIssues(root, label) {
    try {
      const { stdout } = await execFileAsync('gh', labelledIssueArgs(label), { cwd: root, timeout: GIT_NETWORK_TIMEOUT_MS });
      return parseIssueNumbers(stdout);
    } catch {
      // Not a GitHub repository, gh missing or signed out: the row says it never ran.
      return null;
    }
  },
};
