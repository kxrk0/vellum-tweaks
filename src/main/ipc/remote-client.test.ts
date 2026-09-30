/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { ApiServer } from '../api-server/server';
import { freePort } from '../api-server/free-port';
import type { ServedFleet } from '../api-server/fleet-routes';
import {
  fleetOf,
  isTaskBranch,
  newlyFinished,
  probeRunner,
  repositoryIdentity,
  runnerBranchName,
  runnerBundle,
  runnerCall,
} from './remote-client';

vi.mock('electron', () => ({
  app: {
    getVersion: () => 'test-1.0.0',
    getPath: () => process.env['TEMP'] ?? process.env['TMPDIR'] ?? '/tmp',
  },
}));

/** The desktop's half of the remote fleet, against a real `ApiServer`: the
 *  words a user reads when a runner is down, mistokened or too old. */

const fleet: ServedFleet = {
  root: () => '/srv/app',
  list: () => [
    { id: 't1', prompt: 'Fix it', mode: 'agent', status: 'running', createdAt: 1, recentOutput: [] } as any,
    { id: 't2', prompt: 'Odd', mode: 'agent', status: 'completed', createdAt: 2, recentOutput: [] } as any,
  ],
  dispatch: async () => {
    throw new Error('env.yaml setup was not run: /srv/app is not a trusted project.');
  },
  diff: async () => ({ branch: 'b', shortstat: '', diff: '' }),
  bundle: async (id) => ({ branch: id === 't1' ? 'vellum/bg-t1' : '../../heads/main', bundle: Buffer.from('# v2 git bundle\n') }),
  abort: () => true,
  tell: () => {},
  retry: async () => ({ id: 't9' }) as never,
  tidy: async () => ({ removed: 0, kept: 0 }),
  openPR: async () => 'https://github.com/o/r/pull/1',
  discard: async () => {},
};

function host(withFleet: boolean): ApiServer {
  return new ApiServer({
    chatPersistence: null,
    workspace: { getRoot: () => null } as any,
    git: {} as any,
    spend: null,
    chatDispatcher: () => null,
    ...(withFleet ? { fleet: () => fleet } : {}),
  });
}

describe('asking a runner', () => {
  let server: ApiServer;
  let old: ApiServer;
  let url = '';
  let oldUrl = '';
  let token = '';
  let readToken = '';
  let oldToken = '';

  beforeAll(async () => {
    server = host(true);
    const port = await freePort();
    ({ token, readToken } = (await server.start(port)) as any);
    url = `http://127.0.0.1:${port}`;
    old = host(false);
    const oldPort = await freePort();
    oldToken = (await old.start(oldPort)).token ?? '';
    oldUrl = `http://127.0.0.1:${oldPort}`;
  });
  afterAll(async () => {
    await server.stop();
    await old.stop();
  });

  it('reads its fleet and the folder it serves', async () => {
    expect(await fleetOf({ runner: { name: 'box', url }, token })).toEqual({
      runner: 'box',
      root: '/srv/app',
      tasks: [expect.objectContaining({ id: 't1' }), expect.objectContaining({ id: 't2' })],
      failure: null,
    });
  });

  it('carries the runner’s own reason when it cannot start a task', async () => {
    await expect(
      runnerCall({ runner: { name: 'box', url }, token }, '/v1/tasks', { method: 'POST', body: { prompt: 'p' } })
    ).rejects.toThrow('env.yaml setup was not run: /srv/app is not a trusted project.');
  });

  it('names the token, and which one, when the runner refuses it', async () => {
    const fleetWithBadToken = await fleetOf({ runner: { name: 'box', url }, token: 'nope' });
    expect(fleetWithBadToken.failure).toMatch(/rejected the token/);
    await expect(
      runnerCall({ runner: { name: 'box', url }, token: readToken }, '/v1/tasks/t1/abort', { method: 'POST' })
    ).rejects.toThrow(/read-only/);
  });

  it('tells an older runner from an empty one', async () => {
    const f = await fleetOf({ runner: { name: 'old', url: oldUrl }, token: oldToken });
    expect(f.tasks).toEqual([]);
    expect(f.failure).toMatch(/runs no tasks/);
  });

  it('downloads a task’s branch as bytes, and refuses a branch name that would leave its namespace', async () => {
    const got = await runnerBundle({ runner: { name: 'box', url }, token: readToken }, '/v1/tasks/t1/bundle');
    expect(got.branch).toBe('vellum/bg-t1');
    expect(Buffer.from(got.bytes).toString()).toBe('# v2 git bundle\n');
    await expect(runnerBundle({ runner: { name: 'box', url }, token }, '/v1/tasks/t2/bundle')).rejects.toThrow(/usable branch name/);
  });

  it('says the tunnel is down when nothing answers, without throwing out of the list', async () => {
    const closed = `http://127.0.0.1:${await freePort()}`;
    const f = await fleetOf({ runner: { name: 'gone', url: closed }, token });
    expect(f.failure).toMatch(/Could not reach .* is the tunnel up/);
  });
});

describe('a remote task that finished between two looks', () => {
  const look = (status: string, failure: string | null = null) => [
    { runner: 'box', root: null, failure, tasks: [{ id: 't1', prompt: 'Fix it', mode: 'agent', status, createdAt: 1 } as any] },
  ];

  it('is news once, and only when it was live at the last look', () => {
    const seen = new Map<string, string>();
    expect(newlyFinished(seen, look('running'))).toEqual([]);
    expect(newlyFinished(seen, look('completed')).map((f) => f.task.id)).toEqual(['t1']);
    expect(newlyFinished(seen, look('completed'))).toEqual([]);
  });

  it('is not news when this app first saw it already finished, or could not read the runner', () => {
    const seen = new Map<string, string>();
    expect(newlyFinished(seen, look('failed'))).toEqual([]);
    const live = new Map<string, string>();
    newlyFinished(live, look('running'));
    expect(newlyFinished(live, look('completed', 'Could not reach the runner'))).toEqual([]);
  });
});

describe('a runner task’s transcript', () => {
  let server: ApiServer;
  let target: { runner: { name: string; url: string }; token: string };
  const long = 'x'.repeat(20_000);

  beforeAll(async () => {
    server = new ApiServer({
      chatPersistence: {
        getChat: (id: string) => (id === 'c1' ? { id: 'c1', title: 'Fix it' } : null),
        loadHistory: () => [
          { role: 'user', content: 'Fix it' },
          { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'execute_command', input: { command: 'npm test' } }] },
          { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: long }] },
        ],
        loadUiMeta: () => [],
      } as any,
      workspace: { getRoot: () => null } as any,
      git: {} as any,
      spend: null,
      chatDispatcher: () => null,
    });
    const port = await freePort();
    target = { runner: { name: 'box', url: `http://127.0.0.1:${port}` }, token: (await server.start(port)).token ?? '' };
  });
  afterAll(async () => {
    await server.stop();
  });

  it('comes back as the turns the desktop draws, each tool output a preview', async () => {
    const { turns } = await runnerCall<{ turns: any[] }>(target, '/v1/chats/c1/turns');
    expect(turns.map((t) => t.kind)).toEqual(['user', 'assistant']);
    const result: string = turns[1].toolCalls[0].result;
    expect(result.length).toBeLessThan(9_000);
    expect(result).toMatch(/more characters on the runner$/);
  });

  it('says which chat the runner does not have', async () => {
    await expect(runnerCall(target, '/v1/chats/nope/turns')).rejects.toThrow('chat not found');
  });
});

describe('where a runner task’s branch lands here', () => {
  it('under runner/<name>/, never on a branch of the user’s own', () => {
    expect(runnerBranchName('Build Box', 'vellum/bg-1a2b')).toBe('runner/build-box/bg-1a2b');
    expect(runnerBranchName('..', 'fix')).toBe('runner/runner/fix');
    expect(isTaskBranch('vellum/bg-1a2b')).toBe(true);
    for (const bad of ['', '../main', 'a/../b', '-x', 'a b', 'x.lock', 'a//b']) expect(isTaskBranch(bad), bad).toBe(false);
  });
});

describe('which repository a remote names', () => {
  it('reads the same repository through every spelling of its remote', () => {
    const want = 'github.com/kxrk0/vellum-code';
    expect(repositoryIdentity('git@github.com:kxrk0/vellum-code.git')).toBe(want);
    expect(repositoryIdentity('https://github.com/kxrk0/vellum-code')).toBe(want);
    expect(repositoryIdentity('https://someone@github.com/KXRK0/vellum-code.git/')).toBe(want);
    expect(repositoryIdentity('ssh://git@github.com/kxrk0/vellum-code.git')).toBe(want);
    expect(repositoryIdentity('C:\\repos\\app\\')).toBe('c:/repos/app');
    expect(repositoryIdentity('')).toBeNull();
  });
});

describe('asking a runner what it is before saving it', () => {
  let server: ApiServer;
  let url = '';
  let token = '';
  let readToken = '';

  beforeAll(async () => {
    server = new ApiServer({
      chatPersistence: null,
      workspace: { getRoot: () => '/srv/app' } as any,
      git: {
        for: () => ({
          raw: async () => 'git@github.com:kxrk0/vellum-code.git\n',
          status: async () => ({ current: 'main', modified: [], created: [], deleted: [], renamed: [], staged: [], not_added: [] }),
        }),
      } as any,
      spend: null,
      chatDispatcher: () => null,
    });
    const port = await freePort();
    ({ token, readToken } = (await server.start(port)) as any);
    url = `http://127.0.0.1:${port}`;
  });
  afterAll(async () => {
    await server.stop();
  });

  it('says whether it serves this project, and which token it holds', async () => {
    const probe = await probeRunner({ runner: { name: 'box', url }, token }, 'https://github.com/kxrk0/vellum-code');
    expect(probe).toMatchObject({ scope: 'full', root: '/srv/app', sameRepository: true, version: 'test-1.0.0' });
    // This host was given no fleet: it answers, and runs no tasks.
    expect(probe.fleet).toBe(false);
  });

  it('tells a runner serving another repository, and a read-only token', async () => {
    const probe = await probeRunner({ runner: { name: 'box', url }, token: readToken }, 'git@github.com:someone/else.git');
    expect(probe).toMatchObject({ scope: 'read', sameRepository: false });
  });

  it('does not guess when this project has no origin', async () => {
    expect((await probeRunner({ runner: { name: 'box', url }, token }, null)).sameRepository).toBeNull();
  });

  it('refuses a token the runner does not know, with the fix', async () => {
    await expect(probeRunner({ runner: { name: 'box', url }, token: 'nope' }, null)).rejects.toThrow(/rejected the token/);
  });
});

describe("a runner's new sentinel proposals", () => {
  it('learns what is there on the first read, then reports only what is new and waiting', async () => {
    const { newlyProposed } = await import('./remote-client');
    const seen = new Map<string, Set<string>>();
    const view = (ps: Array<[string, 'open' | 'started']>) => ({ proposals: ps.map(([id, state]) => ({ id, state, title: id })) }) as never;
    expect(newlyProposed(seen, 'box', view([['a', 'open']]))).toEqual([]);
    expect(newlyProposed(seen, 'box', view([['a', 'open'], ['b', 'open'], ['c', 'started']])).map((p) => p.id)).toEqual(['b']);
    expect(newlyProposed(seen, 'box', view([['a', 'open'], ['b', 'open']]))).toEqual([]);
    // Another runner is its own first read.
    expect(newlyProposed(seen, 'other', view([['x', 'open']]))).toEqual([]);
  });
});
