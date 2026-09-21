import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { GitConnection, GitRemote } from '@shared/types';

const execFileAsync = promisify(execFile);

/** Every probe here is a shell-out on the UI's critical path. Two seconds is
 *  long for `git --version` and short enough that a hung binary (a stale
 *  network drive, a credential helper waiting on a prompt) never freezes the
 *  connection card. */
const PROBE_TIMEOUT_MS = 4000;
/** The card is read on every panel mount and on every poll tick; re-shelling
 *  six processes for each would cost more than the answer is worth. */
const CACHE_TTL_MS = 15_000;
/** The prompt's snapshot tolerates more staleness than a panel the user is
 *  looking at: a branch that changed thirty seconds ago is still the branch. */
const SNAPSHOT_TTL_MS = 60_000;

/** SecretStore key holding the fallback Personal Access Token. */
export const GITHUB_TOKEN_KEY = 'github:token';

export interface GitConnectionDeps {
  /** Current workspace root, or null when no folder is open. */
  root(): string | null;
  /** The PAT, when the user set one — gh's own credential wins over it. */
  token(): Promise<string | null>;
}

/**
 * GitConnectionService — the one place that answers "can this machine talk to
 * git and to GitHub, and as whom".
 *
 * The app had every local git operation and a gh wrapper for pull requests,
 * but nothing that could say WHY a push failed: no git binary, no identity, no
 * remote, or no GitHub credential are four different problems with four
 * different fixes, and all four used to surface as the same red toast.
 */
export class GitConnectionService {
  private cache: { ts: number; value: GitConnection } | null = null;
  private inFlight: Promise<GitConnection> | null = null;
  /**
   * Whether gh answered as SOMEBODY without help from us — its own keyring
   * credential, or a GH_TOKEN the user set in their own environment. Null
   * until the first probe. It is a field rather than a local because
   * `githubEnv` reads it: a clone runs long after the probe that learned it.
   */
  private ghOwnsCredential: boolean | null = null;

  constructor(private readonly deps: GitConnectionDeps) {}

  /** Cached snapshot. `force` re-probes — used after a login or a clone. */
  async status(force = false): Promise<GitConnection> {
    if (!force && this.cache && Date.now() - this.cache.ts < CACHE_TTL_MS) {
      return this.cache.value;
    }
    // Coalesce: the panel, the poller and the prompt builder all ask at once.
    if (!force && this.inFlight) return this.inFlight;
    const probe = this.probe().then((value) => {
      this.cache = { ts: Date.now(), value };
      this.inFlight = null;
      return value;
    }).catch((err) => {
      this.inFlight = null;
      throw err;
    });
    this.inFlight = probe;
    return probe;
  }

  /** Drop the cache so the next read re-probes (login, logout, clone, remote add). */
  invalidate(): void {
    this.cache = null;
    this.ghOwnsCredential = null;
  }

  /**
   * The cached snapshot, synchronously, for callers that cannot await — the
   * system-prompt builder runs inside a turn. A stale or missing entry kicks
   * ONE background probe (the same shape as GitService.churnSummary), so the
   * first turn of a session may go without the section and every later one
   * has it. Never shells on the prompt's critical path.
   */
  snapshot(): GitConnection | null {
    const fresh = this.cache && Date.now() - this.cache.ts < SNAPSHOT_TTL_MS;
    if (!fresh) void this.status(true).catch(() => undefined);
    return this.cache?.value ?? null;
  }

  /**
   * Environment for a child process that talks to GitHub.
   *
   * The PAT is a FALLBACK, said three ways: `GitConnectionDeps.token` above
   * ("gh's own credential wins over it"), this header before it was true, and
   * the Settings field's own hint in all eleven locales ("Used when the GitHub
   * CLI is unavailable"). Exporting it unconditionally made it the opposite.
   * Measured on gh 2.94.0 against a machine with a keyring credential:
   * `gh auth status` reports that account as `Active account: true`, and
   * `GH_TOKEN=... gh auth status` reports the env token as active and demotes
   * the keyring one to `Active account: false`.
   *
   * So a stale, revoked or narrow PAT silently took over from a working
   * `gh auth login` for every clone, publish and repository listing, and made
   * the probe answer `login: null` — which `connectionGap` turns into "not
   * signed in to GitHub" in the system prompt, on every turn.
   *
   * It never lands in a config file the workspace could commit.
   */
  async githubEnv(): Promise<NodeJS.ProcessEnv> {
    const token = await this.deps.token();
    if (!token) return { ...process.env };
    // A clone can be the first GitHub work of a session, so the fact is
    // learned rather than assumed. Cached 15s like everything else here.
    if (this.ghOwnsCredential === null) await this.status().catch(() => undefined);
    if (this.ghOwnsCredential) return { ...process.env };
    return { ...process.env, GH_TOKEN: token, GITHUB_TOKEN: token };
  }

  /** `git config --global user.name/email` — the only config write we make,
   *  and only when the user typed both fields themselves. */
  async setIdentity(name: string, email: string): Promise<void> {
    const cleanName = name.trim();
    const cleanEmail = email.trim();
    if (!cleanName || !cleanEmail) throw new Error('Both a name and an email are required.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      throw new Error(`"${cleanEmail}" is not an email address git will accept.`);
    }
    await this.git(['config', '--global', 'user.name', cleanName]);
    await this.git(['config', '--global', 'user.email', cleanEmail]);
    this.invalidate();
  }

  // ── Probes ─────────────────────────────────────────────────────────────────

  private async probe(): Promise<GitConnection> {
    const root = this.deps.root();
    const version = await this.gitVersion();

    const base: GitConnection = {
      gitAvailable: version !== null,
      gitVersion: version,
      identity: { name: null, email: null },
      isRepo: false,
      branch: null,
      upstream: null,
      ahead: 0,
      behind: 0,
      remotes: [],
      github: { cliInstalled: false, login: null, tokenSource: null, scopes: [] }
    };

    if (version === null) {
      // No git binary: every GitHub probe below would fail for the same
      // reason, but gh is a separate binary — ask anyway, so "install git"
      // and "sign in" are not conflated.
      base.github = await this.probeGithub();
      return base;
    }

    const [identity, repo, github] = await Promise.all([
      this.probeIdentity(),
      root ? this.probeRepo(root) : Promise.resolve(null),
      this.probeGithub()
    ]);

    return { ...base, identity, github, ...(repo ?? {}) };
  }

  private async gitVersion(): Promise<string | null> {
    try {
      const out = await this.git(['--version']);
      return out.trim().replace(/^git version /, '') || null;
    } catch {
      return null;
    }
  }

  private async probeIdentity(): Promise<{ name: string | null; email: string | null }> {
    const [name, email] = await Promise.all([
      this.git(['config', '--get', 'user.name']).then((s) => s.trim() || null).catch(() => null),
      this.git(['config', '--get', 'user.email']).then((s) => s.trim() || null).catch(() => null)
    ]);
    return { name, email };
  }

  private async probeRepo(root: string): Promise<Partial<GitConnection> | null> {
    try {
      await this.git(['rev-parse', '--is-inside-work-tree'], root);
    } catch {
      return { isRepo: false };
    }
    const branch = await this.git(['rev-parse', '--abbrev-ref', 'HEAD'], root)
      .then((s) => s.trim())
      .catch(() => '');
    const upstream = await this.git(
      ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}'],
      root
    ).then((s) => s.trim() || null).catch(() => null);

    let ahead = 0;
    let behind = 0;
    if (upstream) {
      // `--count --left-right` prints "<behind>\t<ahead>" for upstream...HEAD.
      const counts = await this.git(
        ['rev-list', '--left-right', '--count', `${upstream}...HEAD`],
        root
      ).then((s) => s.trim()).catch(() => '');
      const [b, a] = counts.split(/\s+/);
      behind = Number(b) || 0;
      ahead = Number(a) || 0;
    }

    return {
      isRepo: true,
      branch: branch && branch !== 'HEAD' ? branch : null,
      upstream,
      ahead,
      behind,
      remotes: await this.probeRemotes(root)
    };
  }

  private async probeRemotes(root: string): Promise<GitRemote[]> {
    try {
      const raw = await this.git(['remote', '-v'], root);
      const seen = new Map<string, string>();
      for (const line of raw.split('\n')) {
        // "origin\thttps://github.com/u/r.git (fetch)"
        const m = line.match(/^(\S+)\s+(\S+)\s+\(fetch\)$/);
        if (m?.[1] && m[2] && !seen.has(m[1])) seen.set(m[1], m[2]);
      }
      return [...seen.entries()].map(([name, url]) => ({ name, url }));
    } catch {
      return [];
    }
  }

  private async probeGithub(): Promise<GitConnection['github']> {
    const installed = await this.gh(['--version']).then(() => true).catch(() => false);
    const token = await this.deps.token();
    if (!installed) {
      // No gh: a PAT still authenticates the MCP server and any HTTPS remote
      // that reads GITHUB_TOKEN, so it is a credential even with no CLI.
      this.ghOwnsCredential = false;
      return {
        cliInstalled: false,
        login: null,
        tokenSource: token ? 'pat' : null,
        scopes: []
      };
    }

    // Ask gh as ITSELF first. Handing it our PAT makes it answer AS the PAT,
    // so a probe with the token exported can never tell us whether gh has a
    // credential of its own — which is the fact that decides whether the
    // fallback applies at all.
    let env: NodeJS.ProcessEnv = { ...process.env };
    let login = await this.ghLogin(env);
    this.ghOwnsCredential = login !== null;

    if (!login && token) {
      env = { ...process.env, GH_TOKEN: token, GITHUB_TOKEN: token };
      login = await this.ghLogin(env);
    }

    if (!login) {
      // Same reasoning as the no-CLI branch: the secret is still there and
      // still signs the MCP server's header. A gh that cannot use it is not
      // the same fact as there being nothing to use.
      return { cliInstalled: true, login: null, tokenSource: token ? 'pat' : null, scopes: [] };
    }

    // `gh auth status` names the scopes; it writes to stderr on older
    // versions, which execFile hands back on the error path — hence the catch
    // returning the raw text instead of nothing. It runs under the env that
    // ANSWERED, or it would describe a different account.
    const statusText = await this.gh(['auth', 'status'], env).catch((err: unknown) =>
      err instanceof Error && 'stderr' in err ? String((err as { stderr?: string }).stderr ?? '') : ''
    );
    return {
      cliInstalled: true,
      login,
      tokenSource: this.ghOwnsCredential ? 'gh' : 'pat',
      scopes: parseScopes(statusText)
    };
  }

  /** Who gh says it is under `env`, or null if it says nobody. */
  private async ghLogin(env: NodeJS.ProcessEnv): Promise<string | null> {
    return this.gh(['api', 'user', '--jq', '.login'], env)
      .then((s) => s.trim() || null)
      .catch(() => null);
  }

  // ── Shell ──────────────────────────────────────────────────────────────────

  private async git(args: string[], cwd?: string): Promise<string> {
    const { stdout } = await execFileAsync('git', args, {
      cwd: cwd ?? undefined,
      timeout: PROBE_TIMEOUT_MS,
      maxBuffer: 1024 * 1024,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
      windowsHide: true
    });
    return stdout;
  }

  private async gh(args: string[], env?: NodeJS.ProcessEnv): Promise<string> {
    const { stdout } = await execFileAsync('gh', args, {
      timeout: PROBE_TIMEOUT_MS,
      maxBuffer: 1024 * 1024,
      env: env ?? process.env,
      windowsHide: true
    });
    return stdout;
  }
}

/**
 * Pull the token scopes out of `gh auth status`. The line reads
 * `- Token scopes: 'gist', 'read:org', 'repo'` — quoting and spacing have
 * changed across gh versions, so the parse is deliberately loose and an
 * unrecognised shape yields an empty list rather than a wrong one.
 */
export function parseScopes(statusText: string): string[] {
  const line = statusText.split('\n').find((l) => /token scopes:/i.test(l));
  if (!line) return [];
  const after = line.slice(line.toLowerCase().indexOf('token scopes:') + 'token scopes:'.length);
  return after
    .split(',')
    .map((s) => s.trim().replace(/^['"]|['"]$/g, ''))
    .filter((s) => s.length > 0 && !s.includes(' '));
}

/** A one-line description of what is missing, for the agent's prompt and for
 *  a failed action's message. Null when nothing is missing. */
export function connectionGap(c: GitConnection): string | null {
  if (!c.gitAvailable) return 'git is not installed or not on PATH.';
  if (!c.identity.name || !c.identity.email) {
    return 'git has no user.name/user.email — commits will be refused.';
  }
  if (c.isRepo && c.remotes.length === 0) return 'this repository has no remote.';
  if (c.isRepo && !c.github.login && c.remotes.some((r) => /github\.com/i.test(r.url))) {
    return 'not signed in to GitHub — push and pull-request actions will fail.';
  }
  return null;
}


/**
 * The live service, for callers that cannot be handed one — the agent's
 * prompt builder is assembled deep inside the chat pipeline, and threading a
 * service through six positional parameters to read one cached object is a
 * worse trade than this registration.
 */
let activeService: GitConnectionService | null = null;

/** The shape the system prompt's `## Git` section is built from. */
export interface GitConnectionForPrompt {
  branch: string | null;
  upstream: string | null;
  ahead: number;
  behind: number;
  remotes: string[];
  login: string | null;
  gap: string | null;
}

/**
 * A probe, as the prompt builder wants it — or nothing.
 *
 * Lifted out of `ipc/chat.ts` on 2026-09-20, where it sat inline and so had
 * one caller and no test. The CLI needs the same mapping, and a second copy
 * of it is exactly the duplication the shared-DTO gate exists to stop.
 *
 * `undefined` for a folder that is not a repository: a `## Git` heading over
 * nothing is worse than no heading.
 */
export function gitConnectionForPrompt(
  c: GitConnection | null | undefined
): GitConnectionForPrompt | undefined {
  if (!c || !c.isRepo) return undefined;
  return {
    branch: c.branch,
    upstream: c.upstream,
    ahead: c.ahead,
    behind: c.behind,
    remotes: c.remotes.map((r) => `${r.name} ${r.url}`),
    login: c.github.login,
    gap: connectionGap(c)
  };
}

export function setActiveGitConnection(service: GitConnectionService): void {
  activeService = service;
}

export function gitConnectionSnapshot(): GitConnection | null {
  return activeService?.snapshot() ?? null;
}
