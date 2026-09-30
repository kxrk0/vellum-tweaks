/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import http from 'node:http';
import { ApiServer } from './server';
import { freePort } from './free-port';
import { MAX_REMOTE_BRIEF_CHARS, parseRemoteTaskRequest, taskRoute } from './fleet-routes';
import type { ServedFleet } from './fleet-routes';
import type { BackgroundTaskSummary, RemoteTaskRequest } from '@shared/types';

vi.mock('electron', () => ({
  app: {
    getVersion: () => 'test-1.0.0',
    getPath: () => process.env['TEMP'] ?? process.env['TMPDIR'] ?? '/tmp',
  },
}));

describe('a POST /v1/tasks body', () => {
  it('needs a prompt, trimmed, under the chat cap', () => {
    expect(parseRemoteTaskRequest({ prompt: '  Fix the login bug  ' })).toEqual({
      ok: true,
      request: { prompt: 'Fix the login bug' },
    });
    expect(parseRemoteTaskRequest({ prompt: '   ' })).toEqual({ ok: false, error: expect.stringMatching(/prompt/) });
    expect(parseRemoteTaskRequest({ prompt: 'x'.repeat(MAX_REMOTE_BRIEF_CHARS + 1) })).toEqual({
      ok: false,
      error: expect.stringMatching(/cap/),
    });
    expect(parseRemoteTaskRequest(['a'])).toEqual({ ok: false, error: 'body must be a JSON object' });
  });

  it('takes the modes a terminal runs, and not design', () => {
    expect(parseRemoteTaskRequest({ prompt: 'p', mode: 'debug' })).toEqual({ ok: true, request: { prompt: 'p', mode: 'debug' } });
    expect(parseRemoteTaskRequest({ prompt: 'p', mode: 'design' })).toEqual({ ok: false, error: expect.stringMatching(/^mode/) });
  });

  it('takes done-lines as strings and a model by name, and names the field it refuses', () => {
    expect(parseRemoteTaskRequest({ prompt: 'p', acceptance: ['npm test'], model: ' gpt-oss:120b ' })).toEqual({
      ok: true,
      request: { prompt: 'p', acceptance: ['npm test'], model: 'gpt-oss:120b' },
    });
    // An empty list is no list, so the task carries no pending acceptance.
    expect(parseRemoteTaskRequest({ prompt: 'p', acceptance: [] })).toEqual({ ok: true, request: { prompt: 'p' } });
    expect(parseRemoteTaskRequest({ prompt: 'p', acceptance: [1] })).toEqual({ ok: false, error: expect.stringMatching(/^acceptance/) });
    expect(parseRemoteTaskRequest({ prompt: 'p', model: '' })).toEqual({ ok: false, error: expect.stringMatching(/^model/) });
    expect(parseRemoteTaskRequest({ prompt: 'p', followUp: ' t1 ' })).toEqual({ ok: true, request: { prompt: 'p', followUp: 't1' } });
    expect(parseRemoteTaskRequest({ prompt: 'p', followUp: 3 })).toEqual({ ok: false, error: expect.stringMatching(/^followUp/) });
    expect(parseRemoteTaskRequest({ prompt: 'p', attemptGroup: 'a1b2-c3' })).toEqual({ ok: true, request: { prompt: 'p', attemptGroup: 'a1b2-c3' } });
    expect(parseRemoteTaskRequest({ prompt: 'p', attemptGroup: '../x' })).toEqual({ ok: false, error: expect.stringMatching(/^attemptGroup/) });
  });
});

describe('the per-task path', () => {
  it('reads the id and the action, decoded, and nothing else', () => {
    expect(taskRoute('/v1/tasks/ab%2Fc/diff')).toEqual({ id: 'ab/c', action: 'diff' });
    expect(taskRoute('/v1/tasks/abc')).toBeNull();
    expect(taskRoute('/v1/tasks/abc/diff/more')).toBeNull();
  });
});

const summary = (over: Partial<BackgroundTaskSummary> = {}): BackgroundTaskSummary =>
  ({ id: 't1', prompt: 'Fix it', mode: 'agent', status: 'running', createdAt: 1, recentOutput: [], ...over }) as BackgroundTaskSummary;

describe('the task routes', () => {
  let server: ApiServer;
  let port = 0;
  let token = '';
  let readToken = '';
  const sent: RemoteTaskRequest[] = [];
  const told: string[] = [];
  let rows: BackgroundTaskSummary[] = [];

  const fleet: ServedFleet = {
    root: () => '/srv/app',
    list: () => rows,
    dispatch: async (request) => {
      if (request.model === 'nope') throw new Error('Ollama Cloud has no model "nope".');
      sent.push(request);
      const row = summary({ id: `t${sent.length}`, prompt: request.prompt });
      rows = [...rows, row];
      return row;
    },
    diff: async () => ({ branch: 'vellum/bg-t1', shortstat: '1 file changed', diff: 'diff --git a/x b/x' }),
    bundle: async () => ({ branch: 'vellum/bg-t1', bundle: Buffer.from('bundle bytes') }),
    abort: (id) => rows.some((r) => r.id === id && r.status === 'running'),
    tell: (id, text) => {
      if (!rows.some((r) => r.id === id && r.status === 'running')) throw new Error('The task is not running — send it a follow-up instead.');
      told.push(text);
    },
    retry: async (id) => {
      if (!rows.some((r) => r.id === id && r.status === 'failed')) throw new Error('Only a failed or stopped task is retried.');
      return summary({ id: 'again', prompt: 'retried' });
    },
    tidy: async () => ({ removed: 2, kept: 1 }),
    openPR: async () => {
      throw new Error('The GitHub CLI (gh) is not installed, so the pull request could not be opened.');
    },
    discard: async () => {},
  };

  const call = (method: string, path: string, body?: unknown, bearer = token): Promise<{ status: number; body: any }> =>
    new Promise((resolve, reject) => {
      const payload = body === undefined ? '' : JSON.stringify(body);
      const req = http.request(
        {
          host: '127.0.0.1',
          port,
          path,
          method,
          headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload), Authorization: `Bearer ${bearer}` },
        },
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
    server = new ApiServer({
      chatPersistence: null,
      workspace: { getRoot: () => null } as any,
      git: {} as any,
      spend: null,
      chatDispatcher: () => null,
      fleet: () => fleet,
    });
    port = await freePort();
    const status = await server.start(port);
    token = status.token ?? '';
    readToken = status.readToken ?? '';
  });
  afterAll(async () => {
    await server.stop();
  });

  it('starts a task and lists it with the folder it runs in', async () => {
    const started = await call('POST', '/v1/tasks', { prompt: 'Fix the login bug', acceptance: ['npm test'] });
    expect(started.status).toBe(202);
    expect(started.body.task.prompt).toBe('Fix the login bug');
    expect(sent.at(-1)).toEqual({ prompt: 'Fix the login bug', acceptance: ['npm test'] });

    const listed = await call('GET', '/v1/tasks', undefined, readToken);
    expect(listed.status).toBe(200);
    expect(listed.body.root).toBe('/srv/app');
    expect(listed.body.tasks.map((t: BackgroundTaskSummary) => t.id)).toContain(started.body.task.id);
  });

  it('says why a task could not start, before and after the body is read', async () => {
    expect(await call('POST', '/v1/tasks', { prompt: 'p', mode: 'design' })).toEqual({
      status: 400,
      body: { error: expect.stringMatching(/^mode/) },
    });
    expect(await call('POST', '/v1/tasks', { prompt: 'p', model: 'nope' })).toEqual({
      status: 400,
      body: { error: 'Ollama Cloud has no model "nope".' },
    });
  });

  it('keeps a read-only token away from starting and stopping work', async () => {
    expect((await call('POST', '/v1/tasks', { prompt: 'p' }, readToken)).status).toBe(403);
    expect((await call('POST', '/v1/tasks/t1/abort', undefined, readToken)).status).toBe(403);
  });

  it('answers per task: diff, stop, and the fleet’s own reason when it cannot', async () => {
    expect((await call('GET', '/v1/tasks/t1/diff')).body.shortstat).toBe('1 file changed');
    expect(await call('POST', '/v1/tasks/t1/abort')).toEqual({ status: 200, body: { aborted: true } });
    expect(await call('POST', '/v1/tasks/t1/pr')).toEqual({
      status: 409,
      body: { error: expect.stringMatching(/gh\) is not installed/) },
    });
    expect(await call('POST', '/v1/tasks/t1/discard')).toEqual({ status: 200, body: { discarded: true } });
  });

  it('passes a note to a running task, and says why when it cannot', async () => {
    rows = [summary({ id: 'live', status: 'running' }), summary({ id: 'done', status: 'completed' })];
    expect(await call('POST', '/v1/tasks/live/tell', { text: 'Skip the snapshot test.' })).toEqual({ status: 200, body: { told: true } });
    expect(told).toEqual(['Skip the snapshot test.']);
    expect(await call('POST', '/v1/tasks/done/tell', { text: 'x' })).toEqual({
      status: 409,
      body: { error: expect.stringMatching(/not running/) },
    });
    expect((await call('POST', '/v1/tasks/live/tell', { note: 'x' })).status).toBe(400);
    expect((await call('POST', '/v1/tasks/live/tell', { text: 'x' }, readToken)).status).toBe(403);
    expect((await call('POST', '/v1/tasks/nowhere/tell', { text: 'x' })).status).toBe(404);
  });

  it('retries a failed task and tidies the fleet, and keeps both from a read-only token', async () => {
    rows = [summary({ id: 'bad', status: 'failed' }), summary({ id: 'ok', status: 'completed' })];
    expect(await call('POST', '/v1/tasks/bad/retry')).toEqual({ status: 202, body: { task: expect.objectContaining({ id: 'again' }) } });
    expect((await call('POST', '/v1/tasks/ok/retry')).status).toBe(409);
    expect(await call('POST', '/v1/tasks/tidy')).toEqual({ status: 200, body: { removed: 2, kept: 1 } });
    expect((await call('POST', '/v1/tasks/tidy', undefined, readToken)).status).toBe(403);
    expect((await call('POST', '/v1/tasks/bad/retry', undefined, readToken)).status).toBe(403);
  });

  it('tells a task this runner never had from one it cannot act on', async () => {
    expect((await call('GET', '/v1/tasks/elsewhere/diff')).status).toBe(404);
    expect((await call('POST', '/v1/tasks/t1/merge')).status).toBe(404);
  });
});

describe('a host with no fleet', () => {
  it('answers 503 on every task route, so a caller knows it is the host and not the task', async () => {
    const bare = new ApiServer({
      chatPersistence: null,
      workspace: { getRoot: () => null } as any,
      git: {} as any,
      spend: null,
      chatDispatcher: () => null,
    });
    const port = await freePort();
    const { token } = await bare.start(port);
    const status = (method: string, path: string): Promise<number> =>
      new Promise((resolve, reject) => {
        const req = http.request(
          { host: '127.0.0.1', port, path, method, headers: { Authorization: `Bearer ${token}`, 'Content-Length': 2 } },
          (res) => {
            res.resume();
            res.on('end', () => resolve(res.statusCode ?? 0));
          }
        );
        req.on('error', reject);
        req.end('{}');
      });
    try {
      expect(await status('GET', '/v1/tasks')).toBe(503);
      expect(await status('POST', '/v1/tasks')).toBe(503);
      expect(await status('POST', '/v1/tasks/t1/abort')).toBe(503);
    } finally {
      await bare.stop();
    }
  });
});
