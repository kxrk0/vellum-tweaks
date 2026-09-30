/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import http from 'node:http';
import { ApiServer } from '../api-server/server';
import { freePort } from '../api-server/free-port';
import { RUNNER_MERGE_REFUSAL, sentinelRoute } from '../api-server/sentinel-routes';
import { serveSentinel } from './served';

vi.mock('electron', () => ({
  app: {
    getVersion: () => 'test-1.0.0',
    getPath: () => process.env['TEMP'] ?? process.env['TMPDIR'] ?? '/tmp',
  },
}));

/**
 * The runner's sentinel over HTTP, end to end: a real `RepoSentinel` behind
 * the real server, over a fleet that records what it was asked to start.
 * What it holds: a runner never merges into its checkout, a task it starts
 * needs a worktree, the read token reads and only the full one acts, and a
 * refusal says why.
 */

describe('the sentinel paths', () => {
  it('names each route and nothing else', () => {
    expect(sentinelRoute('/v1/sentinel')).toEqual({ kind: 'view' });
    expect(sentinelRoute('/v1/sentinel/proposals/a%2Fb/start')).toEqual({ kind: 'start', id: 'a/b' });
    expect(sentinelRoute('/v1/sentinel/proposals/x/dismiss')).toEqual({ kind: 'dismiss', id: 'x' });
    expect(sentinelRoute('/v1/sentinel/proposals/x/merge')).toBeNull();
    expect(sentinelRoute('/v1/sentinelx')).toBeNull();
  });
});

describe("a runner's sentinel", () => {
  let dir: string;
  let server: ApiServer;
  let stop: () => void;
  let port = 0;
  let token = '';
  let readToken = '';
  const dispatched: any[] = [];

  const fleet = {
    askModel: async () =>
      JSON.stringify({ proposals: [{ title: 'Handle quotes in CSV cells', brief: 'Escape them.', reason: 'Quotes break rows.', source: 'goal', ref: null, done: [] }] }),
    dispatch: async (opts: any) => {
      dispatched.push(opts);
      return { id: `t${dispatched.length}` } as any;
    },
    list: () => [],
    taskDiff: async () => ({ branch: 'b', shortstat: '', diff: '' }),
    openPRFor: async () => 'https://github.com/o/r/pull/1',
    onChange: () => () => {},
  };

  const call = (method: string, p: string, body?: unknown, bearer = token): Promise<{ status: number; body: any }> =>
    new Promise((resolve, reject) => {
      const payload = body === undefined ? '' : JSON.stringify(body);
      const req = http.request(
        { host: '127.0.0.1', port, path: p, method, headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload), Authorization: `Bearer ${bearer}` } },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c) => chunks.push(Buffer.from(c)));
          res.on('end', () => {
            const text = Buffer.concat(chunks).toString('utf-8');
            resolve({ status: res.statusCode ?? 0, body: text ? JSON.parse(text) : null });
          });
        }
      );
      req.on('error', reject);
      req.end(payload);
    });

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vlm-served-sentinel-'));
    const served = serveSentinel(fleet as any, dir, path.join(dir, 'sentinel.json'));
    stop = served.stop;
    server = new ApiServer({
      chatPersistence: null,
      workspace: { getRoot: () => null } as any,
      git: {} as any,
      spend: null,
      chatDispatcher: () => null,
      sentinel: () => served.sentinel,
    });
    port = await freePort();
    const status = await server.start(port);
    token = status.token ?? '';
    readToken = status.readToken ?? '';
  });
  afterAll(async () => {
    stop();
    await server.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('reads with the read token, and acts only with the full one', async () => {
    const read = await call('GET', '/v1/sentinel', undefined, readToken);
    expect(read.status).toBe(200);
    expect(read.body).toMatchObject({ root: dir, config: null, proposals: [] });
    expect((await call('POST', '/v1/sentinel/patrol', undefined, readToken)).status).toBe(403);
  });

  it('refuses to merge into its own checkout, and says what to choose instead', async () => {
    const refused = await call('POST', '/v1/sentinel', { goal: 'Ship v2', finish: 'merge' });
    expect(refused).toEqual({ status: 400, body: { error: RUNNER_MERGE_REFUSAL } });
    const bad = await call('POST', '/v1/sentinel', { goal: '' });
    expect(bad.status).toBe(400);
  });

  it('patrols, proposes, and starts a proposal in a worktree it must have', async () => {
    expect((await call('POST', '/v1/sentinel', { goal: 'Ship v2', finish: 'pr', enabled: false })).status).toBe(200);
    const patrolled = await call('POST', '/v1/sentinel/patrol');
    expect(patrolled.status).toBe(200);
    const [p] = patrolled.body.proposals;
    expect(p).toMatchObject({ title: 'Handle quotes in CSV cells', state: 'open' });

    const started = await call('POST', `/v1/sentinel/proposals/${p.id}/start`);
    expect(started.status).toBe(200);
    expect(dispatched.at(-1)).toMatchObject({ requireWorktree: true, isolateInWorktree: true, mode: 'agent' });
    expect(started.body.proposals[0]).toMatchObject({ state: 'started', taskId: 't1' });

    const again = await call('POST', `/v1/sentinel/proposals/${p.id}/start`);
    expect(again).toEqual({ status: 409, body: { error: 'That proposal is no longer waiting.' } });
  });

  it('names the field it refuses on a dismissal or an unmute', async () => {
    expect((await call('POST', '/v1/sentinel/proposals/x/dismiss', { reason: 'meh' })).body.error).toMatch(/^reason must be one of/);
    expect((await call('POST', '/v1/sentinel/unmute', { source: 'vibes' })).body.error).toMatch(/^source must be one of/);
    expect((await call('POST', '/v1/sentinel/unmute', { source: 'marker' })).status).toBe(200);
  });
});
