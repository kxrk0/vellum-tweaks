/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import http from 'node:http';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { stripComments } from '@shared/strip-comments';
import { ApiServer } from '../../main/api-server/server';
import { freePort } from '../../main/api-server/free-port';

vi.mock('electron', () => ({
  app: {
    getVersion: () => 'test-1.0.0',
    getPath: () => process.env['TEMP'] ?? process.env['TMPDIR'] ?? '/tmp',
  },
}));

/**
 * Three routes answered 503 on the host that is meant to serve them.
 *
 * Driven live against a real `vellum serve` (2026-09-22), every declared GET
 * route at once:
 *
 *   /v1/status 200  /v1/workspace 200  /v1/chats 200  /v1/spend 200
 *   /v1/spend/series 200  /v1/tools 200
 *   /v1/plugins  503  {"error":"plugin host not initialised"}
 *   /v1/recipes  503  {"error":"recipe store not initialised"}
 *
 * `ApiServerDeps` declares `pluginHost?` and `recipeStore?` and `serve.ts`
 * passed neither, so `POST /v1/recipes/:id/run` went with them. The CLI has
 * both: `bridge/plugin-loader.ts`'s `loadPluginsHeadless()` already returns a
 * live `PluginHost` — it is what `vellum doctor` counts `plugin 1/1 enabled`
 * from — and `recipes/store.ts` exports a module singleton that
 * `agent-bridge.ts` binds to the workspace on every session.
 *
 * The pattern had already been recognised once, in the comment four lines
 * above the gap: "Passing null made /v1/spend and /v1/spend/series permanent
 * 503s on the host that most wants them". Spend was wired; these two were not.
 *
 * `not initialised` reads like a startup race a caller should retry, which is
 * the other half of why this sat: a dashboard polling a remote runner would
 * keep trying something that could never come true.
 */

let PORT = 0;
let token = '';
let server: ApiServer;

const RECIPES = [{ id: 'r1', name: 'Ship it', steps: ['build'] }];
const PLUGINS = [{ id: 'p1', name: 'Example', enabled: true }];

function get(p: string): Promise<{ status: number; body: any }> {
  return new Promise((resolve, reject) => {
    http
      .get(
        { host: '127.0.0.1', port: PORT, path: p, headers: { Authorization: `Bearer ${token}` } },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c) => chunks.push(Buffer.from(c)));
          res.on('end', () => {
            const text = Buffer.concat(chunks).toString('utf-8');
            resolve({ status: res.statusCode ?? 0, body: text ? JSON.parse(text) : null });
          });
        }
      )
      .on('error', reject);
  });
}

function deps(wired: boolean): any {
  return {
    chatPersistence: null,
    workspace: { getRoot: () => null } as any,
    git: {} as any,
    spend: null,
    chatDispatcher: () => null,
    ...(wired
      ? {
          pluginHost: () => ({ list: () => PLUGINS }),
          recipeStore: () => ({
            list: async () => RECIPES,
            get: async (id: string) => RECIPES.find((r) => r.id === id) ?? null,
          }),
        }
      : {}),
  };
}

describe('the routes a host answers depend on what it was handed', () => {
  describe('wired, which is what the CLI can supply', () => {
    beforeAll(async () => {
      server = new ApiServer(deps(true));
      PORT = await freePort();
      const status = await server.start(PORT);
      token = status.token ?? '';
    });
    afterAll(async () => {
      await server.stop();
    });

    it('GET /v1/plugins lists them instead of refusing', async () => {
      const { status, body } = await get('/v1/plugins');
      expect(status).toBe(200);
      expect(body.plugins).toHaveLength(1);
    });

    it('GET /v1/recipes lists them instead of refusing', async () => {
      const { status, body } = await get('/v1/recipes');
      expect(status).toBe(200);
      expect(body.recipes).toHaveLength(1);
    });
  });

  describe('unwired, which is what `vellum serve` was', () => {
    let bare: ApiServer;
    let barePort = 0;
    let bareToken = '';

    beforeAll(async () => {
      bare = new ApiServer(deps(false));
      barePort = await freePort();
      const status = await bare.start(barePort);
      bareToken = status.token ?? '';
    });
    afterAll(async () => {
      await bare.stop();
    });

    const bareGet = (p: string): Promise<{ status: number }> =>
      new Promise((resolve, reject) => {
        http
          .get(
            {
              host: '127.0.0.1',
              port: barePort,
              path: p,
              headers: { Authorization: `Bearer ${bareToken}` },
            },
            (res) => {
              res.resume();
              res.on('end', () => resolve({ status: res.statusCode ?? 0 }));
            }
          )
          .on('error', reject);
      });

    it('answers 503 for both, so the wiring is what decides', async () => {
      expect((await bareGet('/v1/plugins')).status).toBe(503);
      expect((await bareGet('/v1/recipes')).status).toBe(503);
    });
  });
});

describe('vellum serve hands them over', () => {
  const src = stripComments(
    fs.readFileSync(path.join(__dirname, 'serve.ts'), 'utf8')
  );
  const at = src.indexOf('new apiMod.ApiServer({');
  const literal = src.slice(at, src.indexOf('});', at));

  it('constructs its ApiServer somewhere this gate can see', () => {
    expect(at, 'the ApiServer construction moved — re-anchor this').toBeGreaterThan(0);
  });

  // Asked for the VALUE and not the field name. `pluginHost: () => null`
  // carries the key and answers nothing, which is the fault
  // `semantic-search.test.ts` records for `indexFailure` — and a mutation
  // sweep confirmed a name-only gate survives it.
  it('passes the plugin host it loaded, not a null', () => {
    expect(literal).toMatch(/pluginHost:[^,]*plugins\.host/);
  });

  it('passes the recipe store it bound, not a null', () => {
    expect(literal).toMatch(/recipeStore:\s*\(\)\s*=>\s*recipes/);
  });

  it('passes the fleet it built from the agent’s own deps, not a null', () => {
    // A runner with no fleet answers 503 on /v1/tasks, which is the whole of
    // the remote-fleet feature — the same shape as the two above.
    expect(literal).toMatch(/fleet:\s*\(\)\s*=>\s*fleet\?\.fleet/);
    expect(src).toMatch(/createServeFleet\(agent\.agentDeps,\s*git\)/);
  });

  it('checks a finished task the desktop’s way, not by leaving the checker out', () => {
    // An absent checker is not an error: the rows simply claim no check, which
    // is what a runner's tasks did until this was wired.
    const fleet = stripComments(fs.readFileSync(path.join(__dirname, 'serve-fleet.ts'), 'utf8'));
    expect(fleet).toMatch(/verify\.checkIn\(/);
    expect(fleet).toMatch(/new managerMod\.BackgroundManager\(\s*headlessWindow,\s*git,\s*agentDeps,\s*checker,/);
  });

  it('binds that store to this run’s workspace', () => {
    // A singleton the agent bridge may or may not have bound: a runner
    // whose provider will not start still serves its read routes.
    expect(src).toMatch(/recipes\.setWorkspace\(opts\.workspace\)/);
  });
});
