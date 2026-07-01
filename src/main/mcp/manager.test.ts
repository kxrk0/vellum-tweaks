import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => '/tmp/vellum-mcp-test' } }));
vi.mock('../core/logger', () => ({
  logger: { warn: () => {}, error: () => {}, info: () => {}, debug: () => {} },
}));

// Controllable fake MCP Client — every constructed instance is recorded so the
// test can reach in and fire a superseded client's onclose late. Defined via
// vi.hoisted so the (hoisted) vi.mock factory below can reference it.
interface FakeClient {
  onclose: (() => void) | null;
  onerror: ((e: Error) => void) | null;
}
const { clients, FakeClientCtor } = vi.hoisted(() => {
  const clients: FakeClient[] = [];
  class FakeClientCtor {
    onclose: (() => void) | null = null;
    onerror: ((e: Error) => void) | null = null;
    constructor() {
      clients.push(this);
    }
    async connect(): Promise<void> {}
    async listTools(): Promise<{ tools: unknown[] }> {
      return { tools: [] };
    }
    async close(): Promise<void> {}
  }
  return { clients, FakeClientCtor };
});
vi.mock('@modelcontextprotocol/sdk/client/index.js', () => ({ Client: FakeClientCtor }));
vi.mock('@modelcontextprotocol/sdk/client/stdio.js', () => ({
  StdioClientTransport: class {
    constructor(_: unknown) {}
  },
}));
vi.mock('@modelcontextprotocol/sdk/client/sse.js', () => ({
  SSEClientTransport: class {
    constructor(_: unknown) {}
  },
}));

import { MCPManager } from './manager';

function mockWindow(): import('electron').BrowserWindow {
  return {
    isDestroyed: () => false,
    webContents: { send: () => {} },
  } as unknown as import('electron').BrowserWindow;
}

describe('MCPManager stale-onclose guard', () => {
  beforeEach(() => {
    clients.length = 0;
  });

  it('a superseded client onclose firing late does NOT mark the restarted server as error', async () => {
    const mgr = new MCPManager(mockWindow());
    mgr.upsertServer({ name: 'srv', transport: 'stdio', command: 'echo', enabled: true });

    await mgr.start('srv');
    expect(mgr.getStatuses()[0]!.state).toBe('connected');
    // clients[0] = upsert placeholder, clients[1] = first start's connection.
    const firstStartClient = clients[1]!;
    expect(firstStartClient.onclose).toBeTypeOf('function');

    await mgr.restart('srv');
    expect(mgr.getStatuses()[0]!.state).toBe('connected');

    // The OLD client's transport close lands late (process exit is async),
    // after a fresh client is already connected. The guard must ignore it.
    firstStartClient.onclose!();
    expect(mgr.getStatuses()[0]!.state).toBe('connected');
  });

  it("the CURRENT client's onclose still flips status to error on an unexpected close", async () => {
    const mgr = new MCPManager(mockWindow());
    mgr.upsertServer({ name: 'srv', transport: 'stdio', command: 'echo', enabled: true });
    await mgr.start('srv');

    const activeClient = clients[1]!;
    activeClient.onclose!(); // genuine unexpected crash of the live connection
    expect(mgr.getStatuses()[0]!.state).toBe('error');
  });
});
