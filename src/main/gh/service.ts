import { execFile } from 'node:child_process';
import { CHECK_FIELDS, parseCheckRuns, checksOutputIsUsable } from './check-parse';
import type { GhCheckRun, GhPR } from '@shared/types';
import { mapPr, PR_LIST_FIELDS, PR_VIEW_FIELDS } from './pr-map';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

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
      PR_LIST_FIELDS
    ]);
    const items: unknown = JSON.parse(raw);
    return Array.isArray(items) ? items.map(mapPr) : [];
  }

  /**
   * One pull request, with what the detail view renders.
   *
   * The list fields alone left `commits`, `files` and `reviews` undefined, so
   * all three tabs were permanently empty — the overlay was reading fields
   * this method never asked gh for.
   */
  async view(numberOrUrl: number | string): Promise<GhPR> {
    await this.assertAvailable();
    const target = String(numberOrUrl);
    return mapPr(JSON.parse(await this.run(['pr', 'view', target, '--json', PR_VIEW_FIELDS])));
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

  /**
   * The CI checks on a pull request.
   *
   * Two things had to be true for this to work and neither was. It asked for
   * `name,status,conclusion`, which gh answers with `Unknown JSON field:
   * "status"` — those fields have never existed on this subcommand. And
   * `gh pr checks` uses its exit code as data: 8 for pending, 1 for failing,
   * which is exactly the pull request someone looks at. `execFile` rejects on
   * both, so even with the right fields the answer would have been an error.
   */
  async checks(number: number): Promise<GhCheckRun[]> {
    await this.assertAvailable();
    const args = ['pr', 'checks', String(number), '--json', CHECK_FIELDS];
    try {
      return parseCheckRuns(await this.run(args));
    } catch (err) {
      const stdout = (err as { stdout?: string; cause?: { stdout?: string } }).stdout
        ?? (err as { cause?: { stdout?: string } }).cause?.stdout;
      if (checksOutputIsUsable(stdout)) return parseCheckRuns(stdout!);
      throw err;
    }
  }
}
