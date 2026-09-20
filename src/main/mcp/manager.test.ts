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
  closed: boolean;
}
const { clients, FakeClientCtor } = vi.hoisted(() => {
  const clients: FakeClient[] = [];
  class FakeClientCtor {
    onclose: (() => void) | null = null;
    onerror: ((e: Error) => void) | null = null;
    closed = false;
    constructor() {
      clients.push(this);
    }
    async connect(): Promise<void> {}
    async listTools(): Promise<{ tools: unknown[] }> {
      return { tools: [] };
    }
    async close(): Promise<void> {
      this.closed = true;
    }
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

describe('who a failed MCP call is blamed on', () => {
  /**
   * `callTool` has three ways to fail and used to return the same
   * `isError: true` for all of them: the server is not connected, the server
   * RAN the tool and answered no, and the transport threw. Only the middle one
   * is the tool working, and `ToolMetricsStore` puts a >=30% fault rate into
   * the system prompt — so a `get_issue` for an issue that does not exist, a
   * search with no hits, a lint tool reporting findings, each pushed its own
   * server toward "this tool is unreliable here".
   *
   * Same rule the declared skill tools follow: an exit code is a verdict, and
   * `design_contrast` measured 35% faults in this machine's archive from six
   * calls that all worked. MCP is the one place the tool list still grows,
   * so it compounds there.
   */
  const withServer = (callTool: () => Promise<unknown>): MCPManager => {
    const m = new MCPManager(mockWindow());
    (m as unknown as { servers: Map<string, unknown> }).servers.set('github', {
      client: { callTool } as never,
      config: { name: 'github', command: 'x', enabled: true },
      status: { name: 'github', state: 'connected' },
      tools: [{ serverName: 'github', toolName: 'get_issue', originalToolName: 'get_issue' }],
    });
    return m;
  };

  it('blames the server when the server ran the tool and answered no', async () => {
    const m = withServer(async () => ({
      isError: true,
      content: [{ type: 'text', text: 'issue not found' }],
    }));
    const r = await m.callTool('github', 'get_issue', {});
    expect(r.isError).toBe(true);
    expect(r.errorKind).toBe('exit');
  });

  it('claims nothing about kind when the call succeeded', async () => {
    const m = withServer(async () => ({ content: [{ type: 'text', text: 'ok' }] }));
    const r = await m.callTool('github', 'get_issue', {});
    expect(r.isError).toBe(false);
    expect(r.errorKind).toBeUndefined();
  });

  it('keeps a transport failure a fault — nothing ran to answer', async () => {
    const m = withServer(async () => {
      throw new Error('socket hang up');
    });
    const r = await m.callTool('github', 'get_issue', {});
    expect(r.isError).toBe(true);
    expect(r.errorKind).toBeUndefined();
  });

  it('keeps a disconnected server a fault — there is no tool to blame', async () => {
    const m = new MCPManager(mockWindow());
    const r = await m.callTool('nowhere', 'get_issue', {});
    expect(r.isError).toBe(true);
    expect(r.errorKind).toBeUndefined();
  });
});

/**
 * `startAll` had no opposite, and a host that ENDS needs one.
 *
 * A stdio server is a spawned child holding piped streams; nothing unrefs
 * them, so a process that started one cannot reach its own exit. The proof of
 * that is a real process (`stop-all-exit.test.ts`); this is the contract it
 * rests on — that every server gets closed, including one that never
 * connected, because a spawn that is still trying to hand back its
 * `initialize` is exactly the handle in question.
 */
describe('MCPManager.stopAll', () => {
  beforeEach(() => {
    clients.length = 0;
  });

  it('closes every server it holds, connected or not', async () => {
    const mgr = new MCPManager(mockWindow());
    mgr.upsertServer({ name: 'up', transport: 'stdio', command: 'echo', enabled: true });
    mgr.upsertServer({ name: 'never', transport: 'stdio', command: 'echo', enabled: true });
    await mgr.start('up');

    await mgr.stopAll();

    // One close per SERVER, not per client ever built: `start` replaces the
    // client it was seeded with, and a discarded one holds no transport and
    // so no handle.
    expect(clients.filter((c) => c.closed).length, 'a server was left open').toBe(2);
    expect(mgr.getStatuses().map((s) => s.state)).toEqual(['disconnected', 'disconnected']);
    // Nothing is offered to the model afterwards either.
    expect(mgr.listTools()).toEqual([]);
  });

  it('is not a failure on a manager with no servers', async () => {
    await expect(new MCPManager(mockWindow()).stopAll()).resolves.toBeUndefined();
  });

  it('closes the rest when one server refuses to close', async () => {
    const mgr = new MCPManager(mockWindow());
    mgr.upsertServer({ name: 'bad', transport: 'stdio', command: 'echo', enabled: true });
    mgr.upsertServer({ name: 'good', transport: 'stdio', command: 'echo', enabled: true });
    await mgr.start('bad');
    await mgr.start('good');
    const bad = clients.find((c) => !c.closed)!;
    (bad as unknown as { close: () => Promise<void> }).close = async () => {
      throw new Error('pipe already gone');
    };

    await expect(mgr.stopAll()).resolves.toBeUndefined();
    // The one that could close, did. A teardown that gives up at the first
    // throw leaves the handle it was called to release.
    expect(clients.filter((c) => c.closed).length).toBeGreaterThanOrEqual(1);
    // Held at this layer on purpose, and the honest note is that TWO things
    // deliver it: `stop()` swallows its own close errors, and `stopAll` uses
    // `allSettled`. So swapping `allSettled` for `all` is an equivalent
    // mutant TODAY — the sweep says so — and this test still means something,
    // because it holds the property rather than either implementation of it.
  });
});
