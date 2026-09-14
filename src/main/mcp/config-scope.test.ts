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

  it('an unscoped server follows the old rule: the project when one is open', async () => {
    const mgr = new MCPManager(mockWindow());
    await mgr.loadConfig(workspace);
    await mgr.saveConfig([{ name: 'thing', transport: 'stdio', command: 'x', enabled: true }]);

    expect((await readJson(path.join(workspace, '.vellum', 'mcp.json'))).length).toBe(1);
    expect(await readJson(path.join(userDataDir, 'mcp.json'))).toEqual([]);
  });

  it('with no folder open an unscoped server is the user\'s own', async () => {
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
