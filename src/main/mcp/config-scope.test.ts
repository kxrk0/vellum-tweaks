import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const userDataDir = path.join(os.tmpdir(), `vlm-mcp-scope-${process.pid}`);

vi.mock('electron', () => ({ app: { getPath: () => userDataDir } }));
vi.mock('../core/logger', () => ({
  logger: { warn: () => {}, error: () => {}, info: () => {}, debug: () => {} }
}));
vi.mock('@modelcontextprotocol/sdk/client/index.js', () => ({
  Client: class {
    onclose: (() => void) | null = null;
    onerror: ((e: Error) => void) | null = null;
    async connect(): Promise<void> {}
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
  workspace = path.join(userDataDir, 'project');
  await fs.mkdir(path.join(workspace, '.vellum'), { recursive: true });
});

afterEach(async () => {
  await fs.rm(userDataDir, { recursive: true, force: true });
});

async function readJson(file: string): Promise<Record<string, unknown>[]> {
  return JSON.parse(await fs.readFile(file, 'utf8'));
}

/**
 * A server the user installed once has to be there in every project. The
 * manager used to read ONE file — the project's whenever a folder was open —
 * so a global install was invisible inside any project, and re-installing
 * wrote a second copy into whatever folder happened to be open.
 */
describe('MCP config scope', () => {
  it('a global server is visible inside a project', async () => {
    await fs.writeFile(
      path.join(userDataDir, 'mcp.json'),
      JSON.stringify([{ name: 'github', transport: 'http', url: 'https://x.test/mcp', enabled: true }])
    );
    const mgr = new MCPManager(mockWindow());
    await mgr.loadConfig(workspace);

    const github = mgr.getConfigs().find((c) => c.name === 'github');
    expect(github).toBeTruthy();
    expect(github!.scope).toBe('global');
  });

  it('the project wins a name clash — a repo may pin its own build', async () => {
    await fs.writeFile(
      path.join(userDataDir, 'mcp.json'),
      JSON.stringify([{ name: 'db', transport: 'stdio', command: 'global-db', enabled: true }])
    );
    await fs.writeFile(
      path.join(workspace, '.vellum', 'mcp.json'),
      JSON.stringify([{ name: 'db', transport: 'stdio', command: 'project-db', enabled: true }])
    );
    const mgr = new MCPManager(mockWindow());
    await mgr.loadConfig(workspace);

    const db = mgr.getConfigs().find((c) => c.name === 'db')!;
    expect(db.command).toBe('project-db');
    expect(db.scope).toBe('workspace');
  });

  it('saves each server back to the file it belongs to, and never writes scope', async () => {
    const mgr = new MCPManager(mockWindow());
    await mgr.loadConfig(workspace);
    await mgr.saveConfig([
      { name: 'github', transport: 'http', url: 'https://x.test/mcp', enabled: true, scope: 'global' },
      { name: 'local', transport: 'stdio', command: 'npx', enabled: true, scope: 'workspace' }
    ]);

    const globals = await readJson(path.join(userDataDir, 'mcp.json'));
    const locals = await readJson(path.join(workspace, '.vellum', 'mcp.json'));
    expect(globals.map((c) => c['name'])).toEqual(['github']);
    expect(locals.map((c) => c['name'])).toEqual(['local']);
    expect(globals[0]!['scope']).toBeUndefined();
  });

  /**
   * An UNSCOPED config can only come from one place. Every server read off
   * disk is given a scope by `readConfigFile`, so the one route that produces
   * one is `upsertServer` from the Settings form — `MCPTab`'s `blankConfig()`
   * declares none — and the default decided where it landed.
   *
   * It landed in the open folder, which is wrong twice. That folder is often
   * a per-session sandbox (`~/VellumCode/sessions/<id>`), the exact case the
   * 2026-09-14 report found for the CATALOGUE install and which was fixed
   * only on that route: the server goes into a throwaway directory and is
   * never seen again. And when it is a real repository, `.vellum/mcp.json`
   * is a COMMITTED file, while the form's own env box is where a stdio
   * server's token goes — measured below, `GITHUB_PERSONAL_ACCESS_TOKEN`
   * written verbatim into a git-tracked file.
   *
   * The default is the user's own config now, which is what the catalogue
   * install already decided for itself and said why: an account-level server
   * belongs to the user, not to whichever folder happens to be open. A
   * repository's own server is authored in the repository's file, which is
   * how it gets committed and shared.
   */
  it('an unscoped server is the user\'s own even with a folder open', async () => {
    const mgr = new MCPManager(mockWindow());
    await mgr.loadConfig(workspace);
    await mgr.saveConfig([{ name: 'thing', transport: 'stdio', command: 'x', enabled: true }]);

    expect((await readJson(path.join(userDataDir, 'mcp.json'))).length).toBe(1);
    expect(await readJson(path.join(workspace, '.vellum', 'mcp.json'))).toEqual([]);
  });

  it('so a credential typed into the form never reaches a committed file', async () => {
    const mgr = new MCPManager(mockWindow());
    await mgr.loadConfig(workspace);
    // Exactly what the Settings form produces: blankConfig() plus what the
    // user typed. No scope, because the form declares none.
    mgr.upsertServer({
      name: 'gh',
      transport: 'stdio',
      command: 'npx',
      args: ['-y', '@modelcontextprotocol/server-github'],
      env: { GITHUB_PERSONAL_ACCESS_TOKEN: 'ghp_notarealtoken' },
      url: '',
      enabled: true
    });
    await mgr.saveConfig(mgr.getConfigs());

    const inRepo = await fs.readFile(path.join(workspace, '.vellum', 'mcp.json'), 'utf8');
    expect(inRepo).not.toContain('ghp_notarealtoken');
    const mine = await fs.readFile(path.join(userDataDir, 'mcp.json'), 'utf8');
    expect(mine).toContain('ghp_notarealtoken');
  });

  it('but a server that says it is the project\'s still goes there', async () => {
    const mgr = new MCPManager(mockWindow());
    await mgr.loadConfig(workspace);
    await mgr.saveConfig([
      { name: 'thing', transport: 'stdio', command: 'x', enabled: true, scope: 'workspace' }
    ]);

    expect((await readJson(path.join(workspace, '.vellum', 'mcp.json'))).length).toBe(1);
    expect(await readJson(path.join(userDataDir, 'mcp.json'))).toEqual([]);
  });

  it('with no folder open it is the user\'s own too — one rule, not two', async () => {
    const mgr = new MCPManager(mockWindow());
    await mgr.loadConfig(null);
    await mgr.saveConfig([{ name: 'thing', transport: 'stdio', command: 'x', enabled: true }]);

    expect((await readJson(path.join(userDataDir, 'mcp.json'))).length).toBe(1);
  });

  it('the trust gate counts the project\'s servers, not the user\'s own', async () => {
    await fs.writeFile(
      path.join(userDataDir, 'mcp.json'),
      JSON.stringify([{ name: 'mine', transport: 'stdio', command: 'x', enabled: true }])
    );
    await fs.writeFile(
      path.join(workspace, '.vellum', 'mcp.json'),
      JSON.stringify([{ name: 'theirs', transport: 'stdio', command: 'y', enabled: true }])
    );
    const mgr = new MCPManager(mockWindow());
    await mgr.loadConfig(workspace);

    expect(mgr.countEnabledServers()).toBe(1);
  });
});
