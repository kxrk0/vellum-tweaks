import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface GhPR {
  number: number;
  title: string;
  body: string;
  state: 'open' | 'closed' | 'merged';
  url: string;
  baseRef: string;
  headRef: string;
  author: string;
  createdAt: string;
  updatedAt: string;
  reviewDecision?: 'APPROVED' | 'CHANGES_REQUESTED' | 'REVIEW_REQUIRED';
  isDraft: boolean;
  labels: string[];
  checksStatus: 'pass' | 'fail' | 'pending' | 'none';
}

interface GhListItem {
  number: number;
  title: string;
  body: string;
  state: string;
  url: string;
  baseRefName: string;
  headRefName: string;
  author: { login: string };
  createdAt: string;
  updatedAt: string;
  reviewDecision: string | null;
  isDraft: boolean;
  labels: Array<{ name: string }>;
  statusCheckRollup: Array<{ status: string; conclusion: string }> | null;
}

interface GhCheckItem {
  name: string;
  status: string;
  conclusion: string;
}

function mapChecksStatus(
  rollup: Array<{ status: string; conclusion: string }> | null
): 'pass' | 'fail' | 'pending' | 'none' {
  if (!rollup || rollup.length === 0) return 'none';
  if (rollup.some((c) => c.conclusion === 'FAILURE' || c.conclusion === 'ERROR')) return 'fail';
  if (rollup.some((c) => c.status === 'IN_PROGRESS' || c.status === 'QUEUED')) return 'pending';
  if (rollup.every((c) => c.conclusion === 'SUCCESS')) return 'pass';
  return 'pending';
}

function mapReviewDecision(
  val: string | null
): 'APPROVED' | 'CHANGES_REQUESTED' | 'REVIEW_REQUIRED' | undefined {
  if (val === 'APPROVED' || val === 'CHANGES_REQUESTED' || val === 'REVIEW_REQUIRED') return val;
  return undefined;
}

function mapState(val: string): 'open' | 'closed' | 'merged' {
  if (val === 'MERGED') return 'merged';
  if (val === 'CLOSED') return 'closed';
  return 'open';
}

function mapListItem(item: GhListItem): GhPR {
  return {
    number: item.number,
    title: item.title,
    body: item.body ?? '',
    state: mapState(item.state),
    url: item.url,
    baseRef: item.baseRefName,
    headRef: item.headRefName,
    author: item.author?.login ?? '',
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    reviewDecision: mapReviewDecision(item.reviewDecision ?? null),
    isDraft: item.isDraft ?? false,
    labels: (item.labels ?? []).map((l) => l.name),
    checksStatus: mapChecksStatus(item.statusCheckRollup ?? null)
  };
}

const GH_JSON_FIELDS =
  'number,title,body,state,url,baseRefName,headRefName,author,createdAt,updatedAt,reviewDecision,isDraft,labels,statusCheckRollup';

/**
 * `gh pr create` is a WRITE command — it has no `--json` flag (that's only on
 * the read commands: list/view/checks). It prints the new PR's URL as plain
 * text (the last non-empty stdout line). Derive the number from the trailing
 * `/pull/<n>` segment. (The old code pushed `--json url,number` onto create,
 * which gh rejected as an unknown flag → every PR-create errored out.)
 */
export function parseCreatedPr(stdout: string): { url: string; number: number } {
  const url =
    stdout
      .trim()
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.startsWith('http'))
      .pop() ?? '';
  const m = url.match(/\/pull\/(\d+)/);
  return { url, number: m ? Number(m[1]) : 0 };
}

export class GhService {
  private ghPath: string = 'gh';

  private async run(args: string[]): Promise<string> {
    try {
      const { stdout } = await execFileAsync(this.ghPath, args, {
        env: process.env,
        maxBuffer: 10 * 1024 * 1024 // 10 MB
      });
      return stdout;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(`gh CLI error: ${msg}`);
    }
  }

  async available(): Promise<boolean> {
    try {
      await execFileAsync(this.ghPath, ['--version'], { env: process.env });
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Resolve the currently-authenticated GitHub user's login. Returns null
   * when gh isn't installed, the user isn't signed in, or the call fails
   * for any reason — callers should treat this as "we don't know who you
   * are" rather than an error. Cached on first success.
   */
  private currentUserCache: string | null | undefined = undefined;
  async currentUser(): Promise<string | null> {
    if (this.currentUserCache !== undefined) return this.currentUserCache;
    try {
      const { stdout } = await execFileAsync(
        this.ghPath,
        ['api', 'user', '--jq', '.login'],
        { env: process.env, maxBuffer: 64 * 1024 }
      );
      const login = stdout.trim();
      this.currentUserCache = login.length > 0 ? login : null;
      return this.currentUserCache;
    } catch {
      this.currentUserCache = null;
      return null;
    }
  }

  private async assertAvailable(): Promise<void> {
    const ok = await this.available();
    if (!ok) {
      throw new Error(
        'gh CLI is not installed or not in PATH. Install from https://cli.github.com/'
      );
    }
  }

  /**
   * Create a SECRET gist from content and return its URL. Backend-free
   * conversation sharing: unlisted (anyone with the link), deletable by the
   * user on github.com. Content goes through a temp file — gh reads files,
   * and argv has length limits a long transcript would blow.
   */
  async createGist(content: string, filename: string, description: string): Promise<string> {
    await this.assertAvailable();
    const os = await import('node:os');
    const fs = await import('node:fs/promises');
    const pathMod = await import('node:path');
    const tmp = pathMod.join(os.tmpdir(), `vellum-gist-${Date.now()}-${filename}`);
    await fs.writeFile(tmp, content, 'utf-8');
    try {
      const out = await this.run(['gist', 'create', tmp, '--filename', filename, '--desc', description]);
      const url = out.trim().split('\n').filter(Boolean).pop() ?? '';
      if (!/^https:\/\/gist\.github\.com\//.test(url)) {
        throw new Error(`gh gist create returned an unexpected response: ${out.slice(0, 200)}`);
      }
      return url;
    } finally {
      await fs.rm(tmp, { force: true }).catch(() => undefined);
    }
  }

  async list(opts?: { state?: 'open' | 'closed' | 'all'; limit?: number }): Promise<GhPR[]> {
    await this.assertAvailable();
    const state = opts?.state ?? 'open';
    const limit = String(opts?.limit ?? 30);
    const raw = await this.run([
      'pr',
      'list',
      '--state',
      state,
      '--limit',
      limit,
      '--json',
      GH_JSON_FIELDS
    ]);
    const items: GhListItem[] = JSON.parse(raw);
    return items.map(mapListItem);
  }

  async view(numberOrUrl: number | string): Promise<GhPR> {
    await this.assertAvailable();
    const target = String(numberOrUrl);
    const raw = await this.run(['pr', 'view', target, '--json', GH_JSON_FIELDS]);
    const item: GhListItem = JSON.parse(raw);
    return mapListItem(item);
  }

  async create(opts: {
    title: string;
    body: string;
    base?: string;
    draft?: boolean;
  }): Promise<{ url: string; number: number }> {
    await this.assertAvailable();
    const args = ['pr', 'create', '--title', opts.title, '--body', opts.body];
    if (opts.base) args.push('--base', opts.base);
    if (opts.draft) args.push('--draft');
    const raw = await this.run(args);
    return parseCreatedPr(raw);
  }

  async review(
    number: number,
    decision: 'approve' | 'comment' | 'request-changes',
    body?: string
  ): Promise<void> {
    await this.assertAvailable();
    const args = ['pr', 'review', String(number), `--${decision}`];
    if (body) args.push('--body', body);
    await this.run(args);
  }

  async comment(
    number: number,
    opts: { body: string; path?: string; line?: number }
  ): Promise<void> {
    await this.assertAvailable();
    if (opts.path && opts.line !== undefined) {
      // Inline comment via REST API: POST /repos/.../pulls/{pull_number}/comments
      // Requires knowing the commit_id; use gh api directly.
      const prData = await this.view(number);
      // Get the latest commit sha on the head ref via gh api.
      const commitRaw = await this.run([
        'api',
        `repos/{owner}/{repo}/pulls/${number}`,
        '--jq',
        '.head.sha'
      ]);
      const commitId = commitRaw.trim();
      await this.run([
        'api',
        `repos/{owner}/{repo}/pulls/${number}/comments`,
        '--method',
        'POST',
        '--field',
        `body=${opts.body}`,
        '--field',
        `path=${opts.path}`,
        '--field',
        `line=${opts.line}`,
        '--field',
        `commit_id=${commitId}`,
        '--field',
        `side=RIGHT`
      ]);
      void prData; // used for type narrowing only
    } else {
      // Issue-level comment.
      await this.run(['pr', 'comment', String(number), '--body', opts.body]);
    }
  }

  async merge(
    number: number,
    method: 'squash' | 'merge' | 'rebase',
    deleteBranch?: boolean
  ): Promise<void> {
    await this.assertAvailable();
    const args = ['pr', 'merge', String(number), `--${method}`];
    if (deleteBranch) args.push('--delete-branch');
    await this.run(args);
  }

  async close(number: number): Promise<void> {
    await this.assertAvailable();
    await this.run(['pr', 'close', String(number)]);
  }

  async diff(number: number): Promise<string> {
    await this.assertAvailable();
    return this.run(['pr', 'diff', String(number)]);
  }

  async checks(number: number): Promise<{ name: string; status: string; conclusion: string }[]> {
    await this.assertAvailable();
    const raw = await this.run([
      'pr',
      'checks',
      String(number),
      '--json',
      'name,status,conclusion'
    ]);
    const items: GhCheckItem[] = JSON.parse(raw);
    return items.map((c) => ({ name: c.name, status: c.status, conclusion: c.conclusion }));
  }
}
