import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import fs from 'node:fs/promises';
import type { GhRepoSummary } from '@shared/types';

const execFileAsync = promisify(execFile);

/** A repo listing is a network call; a clone is many. The listing gets a short
 *  leash, the clone a long one — and both get ONE, because a hung child here
 *  holds a modal open with no way out. */
const API_TIMEOUT_MS = 20_000;
const CLONE_TIMEOUT_MS = 10 * 60 * 1000;

export interface GithubDeps {
  /** Environment carrying the credential (gh keyring, or our PAT). */
  env(): Promise<NodeJS.ProcessEnv>;
}

/**
 * GithubService — the repository side of GitHub: what you can clone, cloning
 * it, and publishing a local folder that has no remote yet.
 *
 * Deliberately separate from `GhService` (pull requests): that one is a
 * review surface bound to the OPEN workspace, this one runs before a
 * workspace exists.
 */
export class GithubService {
  constructor(private readonly deps: GithubDeps) {}

  /**
   * Repositories the signed-in user can push to, newest-touched first.
   * `affiliation` includes org repos they collaborate on — a user whose work
   * lives entirely in an org saw an empty list without it.
   */
  async listRepos(limit = 50): Promise<GhRepoSummary[]> {
    const raw = await this.gh([
      'api',
      '--paginate',
      `user/repos?per_page=${Math.min(Math.max(limit, 1), 100)}&sort=pushed&affiliation=owner,collaborator,organization_member`,
      '--jq',
      '.[] | {nameWithOwner: .full_name, description: .description, isPrivate: .private, ' +
        'defaultBranch: .default_branch, url: .clone_url, pushedAt: .pushed_at}'
    ]);
    // --jq with a stream expression prints one JSON object per line.
    const repos: GhRepoSummary[] = [];
    for (const line of raw.split('\n')) {
      const text = line.trim();
      if (!text) continue;
      try {
        repos.push(JSON.parse(text) as GhRepoSummary);
      } catch {
        // A malformed line is one repo lost, not a failed listing.
      }
    }
    return repos.slice(0, limit);
  }

  /**
   * Clone `nameWithOwner` into `parentDir/<repo>`. Returns the new directory.
   * Refuses a destination that already exists — git would refuse too, but with
   * a message about an empty directory that says nothing about the folder the
   * user is looking at.
   */
  async clone(nameWithOwner: string, parentDir: string): Promise<string> {
    if (!/^[\w.-]+\/[\w.-]+$/.test(nameWithOwner)) {
      throw new Error(`"${nameWithOwner}" is not an owner/repo name.`);
    }
    const target = path.join(parentDir, nameWithOwner.split('/')[1] ?? 'repo');
    if (await exists(target)) {
      throw new Error(`${target} already exists — pick another folder or open the one you have.`);
    }
    await fs.mkdir(parentDir, { recursive: true });
    await this.gh(['repo', 'clone', nameWithOwner, target], CLONE_TIMEOUT_MS);
    return target;
  }

  /**
   * Publish a local repository: create the GitHub repo from the folder, wire
   * it as `origin`, and push the current branch. `gh repo create --source`
   * does all three, which is why this is one call and not four.
   */
  async publish(root: string, opts: { name: string; private: boolean }): Promise<string> {
    const name = opts.name.trim();
    if (!/^[\w.-]+$/.test(name)) {
      throw new Error(`"${name}" is not a repository name GitHub will accept.`);
    }
    const out = await this.gh(
      [
        'repo',
        'create',
        name,
        '--source', root,
        '--remote', 'origin',
        '--push',
        opts.private ? '--private' : '--public'
      ],
      CLONE_TIMEOUT_MS
    );
    const url = out
      .split('\n')
      .map((l) => l.trim())
      .find((l) => l.startsWith('https://github.com/'));
    return url ?? `https://github.com/${name}`;
  }

  private async gh(args: string[], timeout = API_TIMEOUT_MS): Promise<string> {
    const env = await this.deps.env();
    try {
      const { stdout } = await execFileAsync('gh', args, {
        env,
        timeout,
        maxBuffer: 16 * 1024 * 1024,
        windowsHide: true
      });
      return stdout;
    } catch (err) {
      throw new Error(ghErrorMessage(err));
    }
  }
}

async function exists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

/**
 * gh writes the useful half of a failure to stderr and execFile puts the
 * command line in `message`; showing the message alone gave users
 * "Command failed: gh repo create" and nothing about the name being taken.
 */
export function ghErrorMessage(err: unknown): string {
  const e = err as { stderr?: string; message?: string; code?: string };
  const stderr = typeof e?.stderr === 'string' ? e.stderr.trim() : '';
  if (e?.code === 'ENOENT') {
    return 'gh CLI is not installed or not on PATH. Install it from https://cli.github.com/';
  }
  if (stderr) {
    const line = stderr
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('Welcome to GitHub CLI'))
      .join(' ');
    return line.slice(0, 400);
  }
  return e?.message ? String(e.message).slice(0, 400) : 'gh failed with no output.';
}
