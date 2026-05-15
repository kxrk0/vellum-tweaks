/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import http from 'node:http';
import { ApiServer } from './server';

// Electron's `app` is unavailable in vitest's node env — stub the version call.
vi.mock('electron', () => ({
  app: { getVersion: () => 'test-1.0.0' },
}));

const PORT = 38_400 + Math.floor(Math.random() * 100);
let dispatcherCalls: string[] = [];

function fetchJson(path: string): Promise<{ status: number; body: any }> {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: PORT, path }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c) => chunks.push(Buffer.from(c)));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf-8');
        try {
          resolve({ status: res.statusCode ?? 0, body: text ? JSON.parse(text) : null });
        } catch (err) {
          reject(err);
        }
      });
    }).on('error', reject);
  });
}

function postJson(path: string, body: unknown): Promise<{ status: number; body: any }> {
  return new Promise((resolve, reject) => {
    const payload = typeof body === 'string' ? body : JSON.stringify(body);
    const req = http.request(
      {
        host: '127.0.0.1',
        port: PORT,
        path,
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(Buffer.from(c)));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf-8');
          try {
            resolve({ status: res.statusCode ?? 0, body: text ? JSON.parse(text) : null });
          } catch (err) {
            reject(err);
          }
        });
      }
    );
    req.on('error', reject);
    req.write(payload);
    req.end();
  });
}

describe('ApiServer', () => {
  let server: ApiServer;

  beforeAll(async () => {
    server = new ApiServer({
      chatPersistence: null,
      workspace: {
        getRoot: () => null,
      } as any,
      git: {
        for: () => ({ status: async () => ({ current: 'main', modified: [], created: [], deleted: [], renamed: [], staged: [], not_added: [] }) }),
      } as any,
      spend: null,
      chatDispatcher: () => async (text: string) => {
        dispatcherCalls.push(text);
      },
      pluginHost: () => ({ list: () => [{ manifest: { id: 'test', name: 'Test' } }] }),
      recipeStore: () => ({
        list: async () => [{ id: 'r1', name: 'Recipe One', steps: [{ instruction: 'do thing' }] }],
        get: async (id: string) => {
          if (id === 'r1') return { id: 'r1', name: 'Recipe One', steps: [{ instruction: 'do thing' }] };
          if (id === 'empty') return { id: 'empty', name: 'Empty', steps: [] };
          return null;
        },
      }),
      toolRunner: () => ({
        allowed: new Set(['ok_tool']),
        describe: () => [{ name: 'ok_tool', description: 'fake', capability: 'read' }],
        run: async (name: string, input: Record<string, unknown>) => {
          if (name !== 'ok_tool') throw new Error('unreachable');
          return { content: `ran with ${JSON.stringify(input)}` };
        },
      }),
    });
    await server.start(PORT);
  });

  afterAll(async () => {
    await server.stop();
  });

  it('GET /v1/status returns ok + version', async () => {
    const { status, body } = await fetchJson('/v1/status');
    expect(status).toBe(200);
    expect(body.ok).toBe(true);
    expect(body.version).toBe('test-1.0.0');
    expect(body.port).toBe(PORT);
  });

  it('GET /v1/workspace returns null root when no workspace is open', async () => {
    const { status, body } = await fetchJson('/v1/workspace');
    expect(status).toBe(200);
    expect(body.root).toBe(null);
  });

  it('GET /v1/chats returns 503 when chat persistence is missing', async () => {
    const { status, body } = await fetchJson('/v1/chats');
    expect(status).toBe(503);
    expect(body.error).toMatch(/chat persistence/i);
  });

  it('GET /v1/spend returns 503 when spend manager is missing', async () => {
    const { status, body } = await fetchJson('/v1/spend');
    expect(status).toBe(503);
    expect(body.error).toMatch(/spend manager/i);
  });

  it('unknown path returns 404 with helpful body', async () => {
    const { status, body } = await fetchJson('/v1/does-not-exist');
    expect(status).toBe(404);
    expect(body.error).toBe('Not found');
    expect(body.path).toBe('/v1/does-not-exist');
  });

  it('status() reflects running state', () => {
    const s = server.status();
    expect(s.running).toBe(true);
    expect(s.port).toBe(PORT);
    expect(s.startedAt).toBeGreaterThan(0);
  });

  it('POST /v1/chat/send queues the message via the dispatcher', async () => {
    dispatcherCalls = [];
    const { status, body } = await postJson('/v1/chat/send', { message: 'hello world' });
    expect(status).toBe(202);
    expect(body.queued).toBe(true);
    // Fire-and-forget; give the microtask queue a beat to run.
    await new Promise((r) => setTimeout(r, 10));
    expect(dispatcherCalls).toEqual(['hello world']);
  });

  it('POST /v1/chat/send 400s on empty message', async () => {
    const { status, body } = await postJson('/v1/chat/send', { message: '   ' });
    expect(status).toBe(400);
    expect(body.error).toMatch(/non-empty/);
  });

  it('POST /v1/chat/send 400s on malformed JSON', async () => {
    const { status, body } = await postJson('/v1/chat/send', 'not json');
    expect(status).toBe(400);
    expect(body.error).toMatch(/invalid json/i);
  });

  it('POST to unknown path returns 404', async () => {
    const { status, body } = await postJson('/v1/does-not-exist', {});
    expect(status).toBe(404);
    expect(body.error).toBe('Not found');
  });

  it('GET /v1/plugins returns the installed list', async () => {
    const { status, body } = await fetchJson('/v1/plugins');
    expect(status).toBe(200);
    expect(body.plugins).toHaveLength(1);
    expect(body.plugins[0].manifest.id).toBe('test');
  });

  it('GET /v1/recipes returns the saved recipes', async () => {
    const { status, body } = await fetchJson('/v1/recipes');
    expect(status).toBe(200);
    expect(body.recipes).toHaveLength(1);
    expect(body.recipes[0].id).toBe('r1');
  });

  it('POST /v1/recipes/:id/run dispatches the first step', async () => {
    dispatcherCalls = [];
    const { status, body } = await postJson('/v1/recipes/r1/run', {});
    expect(status).toBe(202);
    expect(body.queued).toBe(true);
    expect(body.steps).toBe(1);
    await new Promise((r) => setTimeout(r, 10));
    expect(dispatcherCalls).toEqual(['do thing']);
  });

  it('POST /v1/recipes/missing/run returns 404', async () => {
    const { status, body } = await postJson('/v1/recipes/missing/run', {});
    expect(status).toBe(404);
    expect(body.error).toMatch(/not found/i);
  });

  it('POST /v1/recipes/empty/run returns 400', async () => {
    const { status, body } = await postJson('/v1/recipes/empty/run', {});
    expect(status).toBe(400);
    expect(body.error).toMatch(/no steps/);
  });

  it('GET /v1/tools returns the allowlist descriptors', async () => {
    const { status, body } = await fetchJson('/v1/tools');
    expect(status).toBe(200);
    expect(body.tools).toHaveLength(1);
    expect(body.tools[0].name).toBe('ok_tool');
  });

  it('POST /v1/tools/:name 403s when the tool is not in the allowlist', async () => {
    const { status, body } = await postJson('/v1/tools/secret_tool', { input: {} });
    expect(status).toBe(403);
    expect(body.error).toMatch(/not exposed/);
  });

  it('POST /v1/tools/ok_tool returns the run() result', async () => {
    const { status, body } = await postJson('/v1/tools/ok_tool', { input: { q: 42 } });
    expect(status).toBe(200);
    expect(body.content).toBe('ran with {"q":42}');
  });

  it('POST /v1/tools/ok_tool accepts empty body', async () => {
    const { status, body } = await postJson('/v1/tools/ok_tool', '');
    expect(status).toBe(200);
    expect(body.content).toBe('ran with {}');
  });

  it('rejects requests with a non-localhost Host header (DNS-rebind defense)', async () => {
    const status = await new Promise<number>((resolve, reject) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port: PORT,
          path: '/v1/status',
          method: 'GET',
          headers: { Host: 'evil.com' },
        },
        (res) => resolve(res.statusCode ?? 0)
      );
      req.on('error', reject);
      req.end();
    });
    expect(status).toBe(421);
  });

  it('returns 405 for PUT (not GET or POST)', async () => {
    const status = await new Promise<number>((resolve, reject) => {
      const req = http.request(
        { host: '127.0.0.1', port: PORT, path: '/v1/status', method: 'PUT' },
        (res) => resolve(res.statusCode ?? 0)
      );
      req.on('error', reject);
      req.end();
    });
    expect(status).toBe(405);
  });
});
