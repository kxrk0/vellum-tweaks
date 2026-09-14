import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => '/tmp/vellum-mcp-secret-test' } }));
vi.mock('../core/logger', () => ({
  logger: { warn: () => {}, error: () => {}, info: () => {}, debug: () => {} }
}));

const { built } = vi.hoisted(() => ({ built: [] as { kind: string; args: unknown[] }[] }));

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
  StdioClientTransport: class {
    constructor(...args: unknown[]) {
      built.push({ kind: 'stdio', args });
    }
  }
}));
vi.mock('@modelcontextprotocol/sdk/client/sse.js', () => ({
  SSEClientTransport: class {
    constructor(...args: unknown[]) {
      built.push({ kind: 'sse', args });
    }
  }
}));
vi.mock('@modelcontextprotocol/sdk/client/streamableHttp.js', () => ({
  StreamableHTTPClientTransport: class {
    constructor(...args: unknown[]) {
      built.push({ kind: 'http', args });
    }
  }
}));

import { MCPManager } from './manager';

function mockWindow(): import('electron').BrowserWindow {
  return {
    isDestroyed: () => false,
    webContents: { send: () => {} }
  } as unknown as import('electron').BrowserWindow;
}

describe('MCP secret expansion', () => {
  beforeEach(() => {
    built.length = 0;
  });

  it('resolves ${secret:…} in a header at spawn — the config file holds the name, the process gets the value', async () => {
    const mgr = new MCPManager(mockWindow());
    mgr.setSecretResolver(async (key) => (key === 'github:token' ? 'ghp_real' : null));
    mgr.upsertServer({
      name: 'github',
      transport: 'http',
      url: 'https://api.githubcopilot.com/mcp/',
      headers: { Authorization: 'Bearer ${secret:github:token}' },
      enabled: true
    });

    await mgr.start('github');

    const http = built.find((b) => b.kind === 'http');
    expect(http).toBeTruthy();
    const opts = http!.args[1] as { requestInit: { headers: Record<string, string> } };
    expect(opts.requestInit.headers.Authorization).toBe('Bearer ghp_real');
    expect(mgr.getStatuses()[0]!.state).toBe('connected');
  });

  it('a missing secret fails the server by NAME instead of connecting with an empty credential', async () => {
    const mgr = new MCPManager(mockWindow());
    mgr.setSecretResolver(async () => null);
    mgr.upsertServer({
      name: 'github',
      transport: 'http',
      url: 'https://api.githubcopilot.com/mcp/',
      headers: { Authorization: 'Bearer ${secret:github:token}' },
      enabled: true
    });

    await mgr.start('github');

    const status = mgr.getStatuses()[0]!;
    expect(status.state).toBe('error');
    expect(status.lastError).toMatch(/github:token/);
    // Nothing was dialled — a 401 from a request we knew would fail is worse
    // than not making it.
    expect(built.some((b) => b.kind === 'http')).toBe(false);
  });

  it('a stdio server inherits the process environment, so npx is still findable', async () => {
    process.env.VLM_SECRET_TEST_MARKER = 'present';
    const mgr = new MCPManager(mockWindow());
    mgr.upsertServer({
      name: 'local',
      transport: 'stdio',
      command: 'npx',
      args: ['-y', 'thing'],
      env: { EXTRA: '1' },
      enabled: true
    });

    await mgr.start('local');

    const stdio = built.find((b) => b.kind === 'stdio');
    const opts = stdio!.args[0] as { env: Record<string, string> };
    expect(opts.env.EXTRA).toBe('1');
    expect(opts.env.VLM_SECRET_TEST_MARKER).toBe('present');
    delete process.env.VLM_SECRET_TEST_MARKER;
  });
});
