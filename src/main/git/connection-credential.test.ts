import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest';

/**
 * The PAT is documented as a FALLBACK in three places, and the code made it
 * the primary.
 *
 *   1. `GitConnectionDeps.token` — "The PAT, when the user set one — gh's own
 *      credential wins over it."
 *   2. `githubEnv`'s own header — "gh keeps its own credential in the OS
 *      keyring and needs no help."
 *   3. The Settings field's hint, in all eleven locales — "Used when the
 *      GitHub CLI is unavailable."
 *
 * `githubEnv` exported `GH_TOKEN`/`GITHUB_TOKEN` whenever a PAT existed, and
 * gh treats those as the ACTIVE account. Measured on gh 2.94.0 with a keyring
 * credential present:
 *
 *   $ gh auth status                    → account kxrk0 (default), Active: true
 *   $ GH_TOKEN=ghp_… gh auth status     → token (GH_TOKEN), Active: true
 *                                          account kxrk0 (default), Active: false
 *
 * So a stale, revoked or narrow PAT silently took over from a working
 * `gh auth login` for every clone, publish and repository listing — and the
 * probe then reported `login: null`, which `connectionGap` turns into "not
 * signed in to GitHub — push and pull-request actions will fail" in the
 * system prompt, on every turn, while the user's own terminal says otherwise.
 *
 * The sibling below it is the same secret answered two ways: with no gh
 * installed a stored PAT reports `tokenSource: 'pat'` (its branch says why —
 * it still authenticates the MCP server and any HTTPS remote that reads
 * GITHUB_TOKEN), and with gh installed but unable to use it the same stored
 * PAT reported `null`, "no credential at all".
 */

const shell = vi.hoisted(() => {
  type Call = { file: string; args: string[]; env: NodeJS.ProcessEnv };
  const calls: Call[] = [];
  let respond: (file: string, args: string[], env: NodeJS.ProcessEnv) => { stdout: string } = () => ({
    stdout: ''
  });
  return {
    calls,
    setRespond(fn: (file: string, args: string[], env: NodeJS.ProcessEnv) => { stdout: string }) {
      respond = fn;
    },
    run(file: string, args: string[], opts: { env?: NodeJS.ProcessEnv }) {
      const env = opts?.env ?? {};
      calls.push({ file, args, env });
      return respond(file, args, env);
    },
    reset() {
      calls.length = 0;
      respond = () => ({ stdout: '' });
    }
  };
});

vi.mock('node:child_process', () => {
  // `connection.ts` promisifies execFile at module scope, and Node's own
  // execFile carries a promisify.custom that resolves { stdout, stderr }. A
  // plain mock would resolve the first callback value instead, so the
  // destructure would read undefined — the symbol is what keeps the shape.
  const execFile = (): never => {
    throw new Error('the callback form of execFile is not used here');
  };
  (execFile as unknown as Record<symbol, unknown>)[Symbol.for('nodejs.util.promisify.custom')] =
    async (file: string, args: string[], opts: { env?: NodeJS.ProcessEnv }) =>
      shell.run(file, args, opts);
  return { execFile };
});

import { GitConnectionService } from './connection';

/**
 * A machine, as the two binaries answer for it.
 *
 * `keyringLogin` is who gh answers as with NO GH_TOKEN exported — its own
 * stored credential. `accepts` are the tokens it will answer for when one IS
 * exported. The two are independent, which is the whole point: the bug is
 * only visible when gh has a credential AND the exported token is bad.
 */
function machine(opts: {
  ghInstalled?: boolean;
  keyringLogin?: string | null;
  accepts?: string[];
  scopes?: string;
}) {
  const ghInstalled = opts.ghInstalled !== false;
  const accepts = new Set(opts.accepts ?? []);
  return (file: string, args: string[], env: NodeJS.ProcessEnv): { stdout: string } => {
    if (file === 'git') {
      if (args[0] === '--version') return { stdout: 'git version 2.45.1\n' };
      if (args[2] === 'user.name') return { stdout: 'Oguz\n' };
      if (args[2] === 'user.email') return { stdout: 'o@example.com\n' };
      return { stdout: '' };
    }
    if (file !== 'gh') return { stdout: '' };
    if (!ghInstalled) throw Object.assign(new Error('spawn gh ENOENT'), { code: 'ENOENT' });
    if (args[0] === '--version') return { stdout: 'gh version 2.94.0\n' };

    const exported = env.GH_TOKEN;
    const login = exported === undefined ? opts.keyringLogin ?? null : accepts.has(exported) ? 'pat-user' : null;
    if (!login) throw Object.assign(new Error('HTTP 401: Bad credentials'), { stderr: '' });
    if (args[0] === 'api') return { stdout: `${login}\n` };
    if (args[0] === 'auth') return { stdout: opts.scopes ?? "  - Token scopes: 'repo', 'read:org'\n" };
    return { stdout: '' };
  };
}

function service(token: string | null) {
  return new GitConnectionService({ root: () => null, token: async () => token });
}

const ghCalls = () => shell.calls.filter((c) => c.file === 'gh' && c.args[0] === 'api');

const ambient = { gh: process.env.GH_TOKEN, github: process.env.GITHUB_TOKEN };

beforeEach(() => {
  shell.reset();
  // The mock reads GH_TOKEN off the env the service built; an ambient one on
  // the developer's own machine would answer for it.
  delete process.env.GH_TOKEN;
  delete process.env.GITHUB_TOKEN;
});

afterAll(() => {
  if (ambient.gh !== undefined) process.env.GH_TOKEN = ambient.gh;
  if (ambient.github !== undefined) process.env.GITHUB_TOKEN = ambient.github;
});

describe("gh's own credential outranks the stored PAT", () => {
  it('answers as gh, and never hands gh the token, when gh is signed in', async () => {
    shell.setRespond(machine({ keyringLogin: 'kxrk0', accepts: [] }));
    const svc = service('ghp_stale000000000000000000000000000000');

    const c = await svc.status(true);

    expect(c.github.login).toBe('kxrk0');
    expect(c.github.tokenSource).toBe('gh');
    expect(c.github.scopes).toEqual(['repo', 'read:org']);
    // The measured failure: gh makes an exported token the active account, so
    // handing it a stale PAT is what produced `login: null` here.
    for (const call of shell.calls.filter((x) => x.file === 'gh')) {
      expect(call.env.GH_TOKEN).toBeUndefined();
      expect(call.env.GITHUB_TOKEN).toBeUndefined();
    }
  });

  it('keeps the token out of the env every clone and publish runs under', async () => {
    shell.setRespond(machine({ keyringLogin: 'kxrk0', accepts: [] }));
    const svc = service('ghp_stale000000000000000000000000000000');
    await svc.status(true);

    // GithubService takes this env for listRepos / clone / publish.
    const env = await svc.githubEnv();
    expect(env.GH_TOKEN).toBeUndefined();
    expect(env.GITHUB_TOKEN).toBeUndefined();
  });

  it('probes before answering when nothing has asked yet', async () => {
    // A clone can be the first GitHub work of a session, so the fact has to be
    // learned rather than assumed — assuming is what shipped.
    shell.setRespond(machine({ keyringLogin: 'kxrk0', accepts: [] }));
    const svc = service('ghp_stale000000000000000000000000000000');

    const env = await svc.githubEnv();
    expect(env.GH_TOKEN).toBeUndefined();
  });

  it('forgets who gh was when the cache is dropped', async () => {
    // `invalidate()` runs on logout, on a clone and on a token change — the
    // three moments the answer can flip.
    shell.setRespond(machine({ keyringLogin: 'kxrk0', accepts: [] }));
    const svc = service('ghp_good00000000000000000000000000000');
    await svc.status(true);
    expect((await svc.githubEnv()).GH_TOKEN).toBeUndefined();

    shell.setRespond(machine({ keyringLogin: null, accepts: ['ghp_good00000000000000000000000000000'] }));
    svc.invalidate();
    expect((await svc.githubEnv()).GH_TOKEN).toBe('ghp_good00000000000000000000000000000');
  });
});

describe('the fallback still fires when there is nothing to fall back from', () => {
  it('uses the PAT when gh has no credential of its own', async () => {
    shell.setRespond(machine({ keyringLogin: null, accepts: ['ghp_good'] }));
    const svc = service('ghp_good');

    const c = await svc.status(true);

    expect(c.github.login).toBe('pat-user');
    expect(c.github.tokenSource).toBe('pat');
    // The scopes come from `gh auth status`, which has to run under the env
    // that ANSWERED — run under the bare environment it would describe a
    // different account, or none.
    expect(c.github.scopes).toEqual(['repo', 'read:org']);
    expect((await svc.githubEnv()).GH_TOKEN).toBe('ghp_good');
  });

  it('asks gh exactly once when there is no PAT to retry with', async () => {
    shell.setRespond(machine({ keyringLogin: null, accepts: [] }));
    const svc = service(null);

    const c = await svc.status(true);

    expect(c.github.login).toBeNull();
    expect(ghCalls()).toHaveLength(1);
    expect((await svc.githubEnv()).GH_TOKEN).toBeUndefined();
  });

  it('retries with the PAT once, and only once', async () => {
    shell.setRespond(machine({ keyringLogin: null, accepts: [] }));
    const svc = service('ghp_stale');

    await svc.status(true);

    expect(ghCalls()).toHaveLength(2);
    expect(ghCalls()[0]!.env.GH_TOKEN).toBeUndefined();
    expect(ghCalls()[1]!.env.GH_TOKEN).toBe('ghp_stale');
  });
});

describe('a stored PAT is a credential whether or not gh can use it', () => {
  it('reports it when gh is not installed', async () => {
    shell.setRespond(machine({ ghInstalled: false }));
    const c = await service('ghp_stale').status(true);

    expect(c.github.cliInstalled).toBe(false);
    expect(c.github.tokenSource).toBe('pat');
  });

  it('records the answer on that path too, so no clone re-probes for it', async () => {
    // Every exit from the probe has to settle the fact, or `githubEnv` reads
    // null forever and shells out again the moment the 15s cache lapses — on
    // exactly the machine where the answer can never change.
    vi.useFakeTimers();
    try {
      shell.setRespond(machine({ ghInstalled: false }));
      const svc = service('ghp_stale');
      await svc.status(true);
      const settled = shell.calls.length;

      vi.setSystemTime(Date.now() + 60_000);
      expect((await svc.githubEnv()).GH_TOKEN).toBe('ghp_stale');
      expect(shell.calls).toHaveLength(settled);
    } finally {
      vi.useRealTimers();
    }
  });

  it('reports it when gh is installed and cannot use it', async () => {
    // Same secret, same machine, one unrelated binary apart. It still signs
    // the MCP server's Authorization header and any HTTPS remote that reads
    // GITHUB_TOKEN, which is the no-CLI branch's own stated reason.
    shell.setRespond(machine({ keyringLogin: null, accepts: [] }));
    const c = await service('ghp_stale').status(true);

    expect(c.github.cliInstalled).toBe(true);
    expect(c.github.login).toBeNull();
    expect(c.github.tokenSource).toBe('pat');
  });

  it('still says nothing when there is no secret at all', async () => {
    shell.setRespond(machine({ keyringLogin: null, accepts: [] }));
    const c = await service(null).status(true);

    expect(c.github.tokenSource).toBeNull();
  });
});
