/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import http from 'node:http';
import { ApiServer, isLocalhostHost, isLocalhostOrigin } from './server';
import { freePort } from './free-port';

// Electron's `app` is unavailable in vitest's node env — stub the version call.
vi.mock('electron', () => ({
  app: {
    getVersion: () => 'test-1.0.0',
    getPath: () => process.env.TEMP ?? process.env.TMPDIR ?? '/tmp',
  },
}));

let PORT = 0;
let dispatcherCalls: string[] = [];
let authToken = '';
let readOnlyToken = '';

function authHeaders(): Record<string, string> {
  return authToken ? { Authorization: `Bearer ${authToken}` } : {};
}

function fetchJson(path: string): Promise<{ status: number; body: any }> {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: PORT, path, headers: authHeaders() }, (res) => {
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
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload), ...authHeaders() },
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
    PORT = await freePort();
    const st = await server.start(PORT);
    authToken = st.token ?? '';
    readOnlyToken = st.readToken ?? '';
  });

  afterAll(async () => {
    await server.stop();
  });

  it('rejects requests without a valid bearer token (401)', async () => {
    const saved = authToken;
    authToken = '';
    try {
      const noToken = await fetchJson('/v1/workspace');
      expect(noToken.status).toBe(401);
      authToken = 'wrong-token';
      const badToken = await fetchJson('/v1/workspace');
      expect(badToken.status).toBe(401);
      // Health check stays open.
      const health = await fetchJson('/v1/status');
      expect(health.status).toBe(200);
    } finally {
      authToken = saved;
    }
  });

  it('read-only token: GET allowed, POST forbidden (403)', async () => {
    const saved = authToken;
    authToken = readOnlyToken;
    try {
      const read = await fetchJson('/v1/workspace');
      expect(read.status).toBe(200);
      const write = await postJson('/v1/chat/send', { message: 'hi' });
      expect(write.status).toBe(403);
    } finally {
      authToken = saved;
    }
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

  it('blocks a cross-origin POST BEFORE it reaches the agent (CSRF guard)', async () => {
    dispatcherCalls = [];
    // text/plain skips the CORS preflight — without the Origin guard this POST
    // would execute and drive the agent for a website the user is visiting.
    const payload = JSON.stringify({ message: 'pwn the agent' });
    const status = await new Promise<number>((resolve, reject) => {
      const req = http.request(
        {
          host: '127.0.0.1', port: PORT, path: '/v1/chat/send', method: 'POST',
          headers: {
            'Content-Type': 'text/plain',
            'Content-Length': Buffer.byteLength(payload),
            Origin: 'https://evil.com',
          },
        },
        (res) => { res.resume(); resolve(res.statusCode ?? 0); }
      );
      req.on('error', reject);
      req.write(payload);
      req.end();
    });
    expect(status).toBe(403);
    await new Promise((r) => setTimeout(r, 10));
    expect(dispatcherCalls).toEqual([]); // the agent never ran
  });

  it('allows a localhost-origin request and reflects that exact origin (never *)', async () => {
    const { status, acao } = await new Promise<{ status: number; acao: string | undefined }>(
      (resolve, reject) => {
        const req = http.request(
          {
            host: '127.0.0.1', port: PORT, path: '/v1/status', method: 'GET',
            headers: { Origin: 'http://localhost:5173' },
          },
          (res) => {
            res.resume();
            resolve({
              status: res.statusCode ?? 0,
              acao: res.headers['access-control-allow-origin'] as string | undefined,
            });
          }
        );
        req.on('error', reject);
        req.end();
      }
    );
    expect(status).toBe(200);
    expect(acao).toBe('http://localhost:5173');
  });

  it('sends no ACAO header for a no-origin (curl / CLI) request', async () => {
    const acao = await new Promise<string | undefined>((resolve, reject) => {
      const req = http.request(
        { host: '127.0.0.1', port: PORT, path: '/v1/status', method: 'GET' },
        (res) => {
          res.resume();
          resolve(res.headers['access-control-allow-origin'] as string | undefined);
        }
      );
      req.on('error', reject);
      req.end();
    });
    expect(acao).toBeUndefined();
  });
});

describe('isLocalhostHost', () => {
  it('accepts loopback hosts with or without a port', () => {
    // The server binds IPv4 loopback only, so these are the reachable forms.
    for (const h of ['127.0.0.1', '127.0.0.1:3839', 'localhost', 'localhost:3839']) {
      expect(isLocalhostHost(h)).toBe(true);
    }
  });

  it('rejects a missing or non-loopback host (DNS-rebind shape)', () => {
    for (const h of [undefined, '', 'evil.com', '127.0.0.1.evil.com', 'localhost.evil.com', '10.0.0.5']) {
      expect(isLocalhostHost(h)).toBe(false);
    }
  });

  it('accepts IPv6 loopback, bracketed and with a port (was a dead branch)', () => {
    for (const h of ['::1', '[::1]', '[::1]:3839']) {
      expect(isLocalhostHost(h)).toBe(true);
    }
  });

  it('does not let a bracketed-IPv6 trick smuggle a hostile authority past the check', () => {
    // "[::1].evil.com" must NOT reduce to "::1" — a naive bracket-slice would.
    for (const h of ['[::1].evil.com', '[::1]evil', '[::1]:80x', '[::1', '::1.evil.com']) {
      expect(isLocalhostHost(h)).toBe(false);
    }
  });
});

describe('isLocalhostOrigin (cross-origin CSRF gate)', () => {
  it('accepts loopback origins (a legit local browser tool)', () => {
    for (const o of [
      'http://localhost:5173',
      'http://127.0.0.1:3839',
      'https://localhost',
      'http://[::1]:8080'
    ]) {
      expect(isLocalhostOrigin(o)).toBe(true);
    }
  });

  it('rejects a website origin — the agent must not run for a visited page', () => {
    for (const o of ['https://evil.com', 'http://attacker.test']) {
      expect(isLocalhostOrigin(o)).toBe(false);
    }
  });

  it('rejects a host that only LOOKS like loopback via a subdomain trick', () => {
    expect(isLocalhostOrigin('https://127.0.0.1.evil.com')).toBe(false);
    expect(isLocalhostOrigin('https://localhost.evil.com')).toBe(false);
  });

  it('rejects empty / malformed / non-origin values', () => {
    for (const o of [undefined, '', 'not a url', 'null']) {
      expect(isLocalhostOrigin(o)).toBe(false);
    }
  });
});

describe('where the tokens live', () => {
  /**
   * Both surfaces that tell a user how to call this API used to name a path
   * of their own — the desktop a hardcoded "userData/api-server-token", the
   * CLI nothing at all — while the only thing that knows it is the server,
   * which resolves against Electron’s userData: the app’s directory on the
   * desktop and `~/.vellum/cli` under the CLI’s stub.
   *
   * The write is best-effort and only warns on failure, so the path is
   * reported only when the files are actually there. Sending a reader to a
   * file that does not exist is the same lie as printing no path at all.
   */
  const minimalDeps = (): any => ({
    chatPersistence: null,
    workspace: { getRoot: () => null } as any,
    git: {} as any,
    spend: null,
    chatDispatcher: () => null,
  });

  it('reports the path it wrote to, and nothing once stopped', async () => {
    const server = new ApiServer(minimalDeps());
    const started = await server.start(await freePort());
    expect(started.tokenPath).toBeTruthy();
    expect(started.tokenPath).toContain('api-server-token');
    const stopped = await server.stop();
    expect(stopped.tokenPath).toBeNull();
  });

  it('reports no path when the token could not be written', async () => {
    const prevTemp = process.env.TEMP;
    const prevTmpdir = process.env.TMPDIR;
    // The mocked app.getPath reads these per call.
    process.env.TEMP = '/no/such/directory/vlm-token-test';
    process.env.TMPDIR = '/no/such/directory/vlm-token-test';
    const server = new ApiServer(minimalDeps());
    try {
      const started = await server.start(await freePort());
      expect(started.running).toBe(true);
      expect(started.token).toBeTruthy();
      expect(started.tokenPath).toBeNull();
    } finally {
      await server.stop();
      if (prevTemp === undefined) delete process.env.TEMP;
      else process.env.TEMP = prevTemp;
      if (prevTmpdir === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = prevTmpdir;
    }
  });
});

describe('GET /v1/events', () => {
  /**
   * A remote runner could be given work and not watched. The POST answers
   * 202 and `/remote-peek` polls for the newest assistant message, so a
   * caller learned a turn had ENDED and nothing about it while it ran.
   *
   * Driven over a real socket because that is where the parts that go wrong
   * live: the headers a proxy reads, a frame that survives a newline in the
   * model's prose, and the teardown when the client hangs up.
   */
  const deps = (
    subscribe: ((cb: (e: unknown) => void) => () => void) | null
  ): any => ({
    chatPersistence: null,
    workspace: { getRoot: () => null },
    git: {},
    spend: null,
    chatDispatcher: () => null,
    agentEvents: () => subscribe,
  });

  /** Read frames off a live SSE connection until `want` of them arrive. */
  function watch(
    port: number,
    token: string,
    want: number
  ): { done: Promise<string[]>; end: () => void } {
    const frames: string[] = [];
    let settle: (v: string[]) => void;
    const done = new Promise<string[]>((r) => { settle = r; });
    const req = http.get(
      { host: '127.0.0.1', port, path: '/v1/events', headers: { Authorization: `Bearer ${token}` } },
      (res) => {
        let buf = '';
        res.on('data', (c) => {
          buf += String(c);
          let i = buf.indexOf('\n\n');
          while (i >= 0) {
            const frame = buf.slice(0, i);
            buf = buf.slice(i + 2);
            if (!frame.startsWith(':')) frames.push(frame);
            if (frames.length >= want) settle(frames);
            i = buf.indexOf('\n\n');
          }
        });
        (req as any).__res = res;
      }
    );
    return { done, end: () => req.destroy() };
  }

  it('streams the agent\u2019s events, and stops listening when the client goes', async () => {
    let emit: ((e: unknown) => void) | null = null;
    let live = 0;
    const server = new ApiServer(
      deps((cb) => {
        emit = cb;
        live += 1;
        return () => { live -= 1; };
      })
    );
    const port = await freePort();
    const started = await server.start(port);
    try {
      const w = watch(port, started.token ?? '', 2);
      // The subscription is made when the request lands, not when it is made.
      await new Promise((r) => setTimeout(r, 200));
      expect(live).toBe(1);

      emit!({ type: 'turn-started' });
      emit!({ type: 'text-delta', delta: 'line one\nline two' });
      const frames = await w.done;

      expect(frames[0]).toContain('event: turn-started');
      const data = frames[1]!.split('\n').find((l) => l.startsWith('data: '))!.slice(6);
      expect(JSON.parse(data).delta).toBe('line one\nline two');

      w.end();
      await new Promise((r) => setTimeout(r, 300));
      expect(live, 'the subscription outlived the connection').toBe(0);
    } finally {
      await server.stop();
    }
  }, 20_000);

  it('says so rather than hanging when the host has no agent', async () => {
    const server = new ApiServer(deps(null));
    const port = await freePort();
    const started = await server.start(port);
    try {
      const body = await new Promise<{ status: number; text: string }>((resolve, reject) => {
        http
          .get(
            {
              host: '127.0.0.1',
              port,
              path: '/v1/events',
              headers: { Authorization: `Bearer ${started.token}` },
            },
            (res) => {
              let t = '';
              res.on('data', (c) => (t += String(c)));
              res.on('end', () => resolve({ status: res.statusCode ?? 0, text: t }));
            }
          )
          .on('error', reject);
      });
      expect(body.status).toBe(503);
      expect(body.text).toMatch(/no agent/i);
    } finally {
      await server.stop();
    }
  }, 20_000);

  it('refuses a watcher with no token', async () => {
    const server = new ApiServer(deps(() => () => {}));
    const port = await freePort();
    const started = await server.start(port);
    try {
      const status = await new Promise<number>((resolve, reject) => {
        http
          .get({ host: '127.0.0.1', port, path: '/v1/events' }, (res) => {
            res.resume();
            resolve(res.statusCode ?? 0);
          })
          .on('error', reject);
      });
      expect(status).toBe(401);
      expect(started.running).toBe(true);
    } finally {
      await server.stop();
    }
  }, 20_000);
});

describe('POST /v1/chat/abort', () => {
  /**
   * A turn could be dispatched and watched and not stopped, so a runner
   * given the wrong work ran to the agent's sixty-minute wall clock on the
   * user's own provider budget and the only way out was to kill the server.
   */
  const deps = (abort: (() => boolean) | null): any => ({
    chatPersistence: null,
    workspace: { getRoot: () => null },
    git: {},
    spend: null,
    chatDispatcher: () => null,
    abortTurn: () => abort,
  });

  function post(port: number, token: string, path: string): Promise<{ status: number; text: string }> {
    return new Promise((resolve, reject) => {
      const req = http.request(
        { host: '127.0.0.1', port, path, method: 'POST', headers: { Authorization: `Bearer ${token}` } },
        (res) => {
          let t = '';
          res.on('data', (c) => (t += String(c)));
          res.on('end', () => resolve({ status: res.statusCode ?? 0, text: t }));
        }
      );
      req.on('error', reject);
      req.end();
    });
  }

  it('stops the turn, and reports whether there was one', async () => {
    let calls = 0;
    let running = true;
    const server = new ApiServer(
      deps(() => {
        calls += 1;
        const was = running;
        running = false;
        return was;
      })
    );
    const port = await freePort();
    const started = await server.start(port);
    try {
      const first = await post(port, started.token ?? '', '/v1/chat/abort');
      expect(first.status).toBe(200);
      expect(JSON.parse(first.text).aborted).toBe(true);

      // Nothing running is an ANSWER, not a failure.
      const second = await post(port, started.token ?? '', '/v1/chat/abort');
      expect(second.status).toBe(200);
      expect(JSON.parse(second.text).aborted).toBe(false);
      expect(calls).toBe(2);
    } finally {
      await server.stop();
    }
  }, 20_000);

  it('says so on a host with no agent', async () => {
    const server = new ApiServer(deps(null));
    const port = await freePort();
    const started = await server.start(port);
    try {
      const out = await post(port, started.token ?? '', '/v1/chat/abort');
      expect(out.status).toBe(503);
      expect(out.text).toMatch(/no agent/i);
    } finally {
      await server.stop();
    }
  }, 20_000);

  /**
   * Stopping is a side effect, so the read-only token must not reach it —
   * that is the whole point of there being two.
   */
  it('refuses the read-only token', async () => {
    const server = new ApiServer(deps(() => true));
    const port = await freePort();
    const started = await server.start(port);
    try {
      const out = await post(port, started.readToken ?? '', '/v1/chat/abort');
      expect(out.status).toBe(403);
    } finally {
      await server.stop();
    }
  }, 20_000);
});
