/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import http from 'node:http';
import { ApiServer } from './server';

// Electron's `app` is unavailable in vitest's node env — stub the version call.
vi.mock('electron', () => ({
  app: { getVersion: () => 'test-1.0.0' },
}));

const PORT = 38_400 + Math.floor(Math.random() * 100);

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
});
