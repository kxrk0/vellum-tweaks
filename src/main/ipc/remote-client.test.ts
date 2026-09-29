/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { ApiServer } from '../api-server/server';
import { freePort } from '../api-server/free-port';
import type { ServedFleet } from '../api-server/fleet-routes';
import { fleetOf, newlyFinished, runnerCall } from './remote-client';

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
  list: () => [{ id: 't1', prompt: 'Fix it', mode: 'agent', status: 'running', createdAt: 1, recentOutput: [] } as any],
  dispatch: async () => {
    throw new Error('env.yaml setup was not run: /srv/app is not a trusted project.');
  },
  diff: async () => ({ branch: 'b', shortstat: '', diff: '' }),
  abort: () => true,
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
      tasks: [expect.objectContaining({ id: 't1' })],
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
