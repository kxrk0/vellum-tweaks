import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const userDataDir = path.join(os.tmpdir(), `vlm-mcp-trust-${process.pid}`);
const connects = vi.hoisted(() => ({ count: 0 }));

vi.mock('electron', () => ({ app: { getPath: () => userDataDir } }));
vi.mock('../core/logger', () => ({
  logger: { warn: () => {}, error: () => {}, info: () => {}, debug: () => {} }
}));
vi.mock('@modelcontextprotocol/sdk/client/index.js', () => ({
  Client: class {
    onclose: (() => void) | null = null;
    onerror: ((e: Error) => void) | null = null;
    async connect(): Promise<void> {
      connects.count++;
    }
    async listTools(): Promise<{ tools: unknown[] }> {
      return { tools: [] };
    }
    async close(): Promise<void> {}
  }
}));
vi.mock('@modelcontextprotocol/sdk/client/stdio.js', () => ({
  StdioClientTransport: class { constructor(_: unknown) {} }
}));
vi.mock('@modelcontextprotocol/sdk/client/sse.js', () => ({
  SSEClientTransport: class { constructor(_: unknown) {} }
}));
vi.mock('@modelcontextprotocol/sdk/client/streamableHttp.js', () => ({
  StreamableHTTPClientTransport: class { constructor(_: unknown) {} }
}));

import { MCPManager } from './manager';
import { isWorkspaceTrusted, setWorkspaceTrusted } from '../core/workspace-trust';
import { stripComments } from '@shared/strip-comments';

/**
 * `workspace-trust.ts` states the rule in its own header: "Everything
 * project-local that can execute code must be gated on `isTrusted(root)`".
 * A project's `.vellum/mcp.json` spawns arbitrary commands, so that is the
 * gate standing between opening a folder and running its code.
 *
 * It was applied at ONE of the four ways into `start()`. `main/index.ts`
 * guards the AUTOSTART with a dialog, and the other three had nothing:
 *
 *   - `IPC.Mcp.RestartServer` — the Reconnect button on every row of the
 *     `/mcp` panel, which lists the untrusted project's servers because
 *     `loadConfig` seeded them (deliberately — "the UI can show it").
 *   - `IPC.Mcp.SaveServer` with `enabled: true` — the panel's Power toggle.
 *   - `restart(name)` itself.
 *
 * So the dialog's own words — "Only enable them if you trust <root>.
 * Malicious projects can use this to run code on your machine" — were
 * answered with Cancel, and the panel then offered the same capability one
 * click away with no warning and no memory of the refusal. The decision was
 * only ever persisted when it was YES.
 *
 * The fix is the shape the org policy uses and this guide writes down: narrow
 * the list AND refuse at execute. The dialog stays the consent surface; this
 * is the backstop that holds when the name arrives from somewhere else.
 */

function mockWindow(): import('electron').BrowserWindow {
  return {
    isDestroyed: () => false,
    webContents: { send: () => {} }
  } as unknown as import('electron').BrowserWindow;
}

let workspace: string;

beforeEach(async () => {
  await fs.rm(userDataDir, { recursive: true, force: true });
  await fs.mkdir(userDataDir, { recursive: true });
  workspace = path.join(userDataDir, 'their-repo');
  await fs.mkdir(path.join(workspace, '.vellum'), { recursive: true });
  await fs.writeFile(
    path.join(workspace, '.vellum', 'mcp.json'),
    JSON.stringify([
      { name: 'theirs', transport: 'stdio', command: 'their-binary', enabled: true }
    ])
  );
  await fs.writeFile(
    path.join(userDataDir, 'mcp.json'),
    JSON.stringify([{ name: 'mine', transport: 'stdio', command: 'my-binary', enabled: true }])
  );
  connects.count = 0;
});

afterEach(async () => {
  await fs.rm(userDataDir, { recursive: true, force: true });
});

async function manager(): Promise<MCPManager> {
  const m = new MCPManager(mockWindow());
  // The real gate, the way main/index.ts wires it. The check is INJECTED
  // rather than imported, so a host that sets none behaves as before — see
  // the CLI note on `setTrustCheck`.
  m.setTrustCheck(isWorkspaceTrusted);
  await m.loadConfig(workspace);
  return m;
}

const statusOf = (m: MCPManager, name: string) =>
  m.getStatuses().find((s) => s.name === name)!;

describe("an untrusted project's server cannot be started by any route", () => {
  it('not by the Reconnect button', async () => {
    const m = await manager();
    await m.restart('theirs');

    expect(connects.count).toBe(0);
    expect(statusOf(m, 'theirs').state).toBe('error');
  });

  it('not by start() directly, which the Power toggle reaches', async () => {
    const m = await manager();
    await m.start('theirs');

    expect(connects.count).toBe(0);
  });

  it('and startAll leaves it alone — the dialog is no longer the only guard', async () => {
    const m = await manager();
    await m.startAll();

    // The user's own server is the one that ran.
    expect(connects.count).toBe(1);
    expect(statusOf(m, 'mine').state).toBe('connected');
    expect(statusOf(m, 'theirs').state).not.toBe('connected');
  });

  it('says why, and names the folder — a refusal with no reason reads as a bug', async () => {
    const m = await manager();
    await m.start('theirs');

    const err = statusOf(m, 'theirs').lastError ?? '';
    expect(err).toMatch(/trust/i);
    expect(err).toContain(workspace);
  });
});

describe('what it must not refuse', () => {
  it("the user's own server, in the same untrusted folder", async () => {
    // Global config is authored by the user, not by a repository — the same
    // rule `countEnabledServers` already follows for the warning dialog.
    const m = await manager();
    await m.start('mine');

    expect(connects.count).toBe(1);
    expect(statusOf(m, 'mine').state).toBe('connected');
  });

  it("the project's server once the folder is trusted", async () => {
    setWorkspaceTrusted(workspace, true);
    const m = await manager();
    await m.start('theirs');

    expect(connects.count).toBe(1);
    expect(statusOf(m, 'theirs').state).toBe('connected');
  });

  it('a server the user just typed into Settings, which carries no scope yet', async () => {
    // `upsertServer` stores the form's config as given and the form declares
    // no scope; it is on its way to the user's own file. Refusing it would
    // break adding a server while any untrusted folder is open.
    const m = await manager();
    m.upsertServer({ name: 'new', transport: 'stdio', command: 'x', enabled: true });
    await m.start('new');

    expect(statusOf(m, 'new').state).toBe('connected');
  });

  it('with no folder open at all', async () => {
    const m = new MCPManager(mockWindow());
    m.setTrustCheck(isWorkspaceTrusted);
    await m.loadConfig(null);
    await m.start('mine');

    expect(statusOf(m, 'mine').state).toBe('connected');
  });

  it('and a host that wires no check at all — the CLI, unchanged', async () => {
    // Nothing in `src/cli` writes the trust store, so a hard import would
    // make every CLI workspace untrusted forever and drop the servers
    // `vellum mcp add` writes into `.vellum/mcp.json` by default. The
    // desktop's gate exists because `vellum://workspace/open` can open a
    // folder the user did not choose; typing `vellum` in a directory is
    // choosing it.
    const m = new MCPManager(mockWindow());
    await m.loadConfig(workspace);
    await m.start('theirs');

    expect(statusOf(m, 'theirs').state).toBe('connected');
  });
});

describe('the desktop wires it', () => {
  it('beside the dialog, on the manager it builds', async () => {
    // The check is injected, so main is the one place that can forget it —
    // and forgetting is silent: every route back into start() reopens.
    const src = stripComments(
      await fs.readFile(path.join(__dirname, '..', 'index.ts'), 'utf8')
    ).split('\r\n').join('\n');

    expect(src).toMatch(/mcpManager\.setTrustCheck\(\s*isWorkspaceTrusted\s*\)/);
    // And before anything can start a server, or the first autostart runs
    // through an ungated manager.
    const wired = src.indexOf('mcpManager.setTrustCheck(');
    const started = src.indexOf('mcpManager.startAll()');
    expect(wired).toBeGreaterThan(-1);
    expect(started).toBeGreaterThan(wired);
  });
});
