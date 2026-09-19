import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { createServeAgent } from './serve-agent';

/**
 * `vellum serve` could not run a task, which is the only thing a remote
 * runner is for.
 *
 * `ipc/remote.ts` POSTs `/v1/chat/send` to a named `vellum serve` endpoint
 * (`/remote <name> <task>`) and reads the newest chat back from `/v1/chats`
 * (`/remote-peek`). The CLI passed `chatDispatcher: () => null`, so
 * `routeChatSend` answered `503 chat dispatcher not ready` on every call —
 * permanently, not while something booted. The peek half worked and had
 * nothing to find, because nothing was ever dispatched. A slash command, a
 * settings surface, a SecretStore tier and the ContextBar's Local menu all
 * point at that endpoint.
 *
 * The agent it needs was already built: `createAgentBridge` is what
 * `vellum chat` runs on and it carries `submit`, a persisted `chatId` and a
 * shutdown. What was missing is the wrapper — resolve a provider, serialise
 * the turns, and let a server that has no key still serve its read routes.
 */

type Bridge = {
  submit: (text: string) => Promise<void>;
  chatId: string | null;
  on: (fn: (e: unknown) => void) => () => void;
  abort: () => void;
  shutdown: () => void;
};

const bridgeThat = (over: Partial<Bridge> = {}): Bridge => ({
  submit: vi.fn(async () => {}),
  chatId: 'chat-1',
  on: vi.fn(() => () => {}),
  abort: vi.fn(),
  shutdown: vi.fn(),
  ...over,
});

const opts = { workspace: '/w', provider: 'anthropic' as const, model: 'claude-x' };

describe('the agent behind vellum serve', () => {
  it('dispatches a message to the agent bridge', async () => {
    const bridge = bridgeThat();
    const agent = await createServeAgent(opts, async () => bridge);
    expect(agent.ok).toBe(true);
    if (!agent.ok) return;

    await agent.dispatch('summarise the repo');
    expect(bridge.submit).toHaveBeenCalledWith('summarise the repo');
    expect(agent.chatId).toBe('chat-1');
  });

  /**
   * One bridge is one Agent, and `Agent.sendMessage` appends to one history.
   * The route is fire-and-forget 202, so two clients can POST inside one
   * turn; unserialised, the second would interleave with the first.
   */
  it('runs turns one at a time, in the order they arrived', async () => {
    const order: string[] = [];
    let release: (() => void) | null = null;
    const bridge = bridgeThat({
      submit: async (text: string) => {
        order.push(`start:${text}`);
        if (text === 'a') await new Promise<void>((r) => { release = r; });
        order.push(`end:${text}`);
      },
    });
    const agent = await createServeAgent(opts, async () => bridge);
    if (!agent.ok) throw new Error('expected an agent');

    const first = agent.dispatch('a');
    const second = agent.dispatch('b');
    await Promise.resolve();
    expect(order).toEqual(['start:a']);

    release!();
    await Promise.all([first, second]);
    expect(order).toEqual(['start:a', 'end:a', 'start:b', 'end:b']);
  });

  /**
   * A turn that throws is one failed request, not a dead server. The route
   * already answered 202 and dropped the promise, so a rejection that
   * poisoned the queue would take every later dispatch with it.
   */
  it('survives a turn that throws and still runs the next one', async () => {
    let calls = 0;
    const bridge = bridgeThat({
      submit: async () => {
        calls += 1;
        if (calls === 1) throw new Error('provider refused');
      },
    });
    const agent = await createServeAgent(opts, async () => bridge);
    if (!agent.ok) throw new Error('expected an agent');

    await expect(agent.dispatch('first')).resolves.toBeUndefined();
    await agent.dispatch('second');
    expect(calls).toBe(2);
  });

  /**
   * A server with no usable key is a legitimate read-only server. It must
   * still start — and say which of the two reasons it is.
   */
  it('reports no provider rather than throwing', async () => {
    const agent = await createServeAgent(
      { workspace: '/w' },
      async () => bridgeThat()
    );
    expect(agent.ok).toBe(false);
    if (agent.ok) return;
    expect(agent.reason).toMatch(/provider|key/i);
  });

  it('reports the bridge’s own failure when one is configured but will not start', async () => {
    const agent = await createServeAgent(opts, async () => {
      throw new Error('No key for anthropic');
    });
    expect(agent.ok).toBe(false);
    if (agent.ok) return;
    expect(agent.reason).toContain('No key for anthropic');
  });

  it('names what it is running on, for the banner', async () => {
    const agent = await createServeAgent(opts, async () => bridgeThat());
    if (!agent.ok) throw new Error('expected an agent');
    expect(agent.label).toContain('anthropic');
    expect(agent.label).toContain('claude-x');
  });

  /**
   * `GET /v1/events` is what turns a runner you can only poll into one you
   * can watch, and the subscription it hands each connection is the
   * bridge's own. Forwarded rather than re-implemented: the agent's events
   * already have exactly one shape.
   */
  it('forwards a watcher straight to the bridge, and its unsubscribe back', async () => {
    const off = vi.fn();
    const bridge = bridgeThat({ on: vi.fn(() => off) });
    const agent = await createServeAgent(opts, async () => bridge);
    if (!agent.ok) throw new Error('expected an agent');

    const seen: unknown[] = [];
    const stop = agent.subscribe((e) => seen.push(e));
    expect(bridge.on).toHaveBeenCalledTimes(1);

    // The bridge decides what a subscriber receives; this only has to pass
    // the function through untouched.
    const handed = (bridge.on as unknown as { mock: { calls: Array<[(e: unknown) => void]> } })
      .mock.calls[0]![0];
    handed({ type: 'turn-started' });
    expect(seen).toEqual([{ type: 'turn-started' }]);

    stop();
    expect(off).toHaveBeenCalled();
  });

  /**
   * A turn you can start and watch but not stop is a turn that spends the
   * user's own provider budget until the agent's sixty-minute wall clock
   * gives up. The bridge has always had `abort`; nothing reached it.
   */
  it('stops the running turn through the bridge, and says whether there was one', async () => {
    const bridge = bridgeThat();
    const agent = await createServeAgent(opts, async () => bridge);
    if (!agent.ok) throw new Error('expected an agent');
    expect(agent.abort()).toBe(true);
    expect(bridge.abort).toHaveBeenCalled();
  });

  it('hands the bridge’s shutdown back so the server can close it', async () => {
    const bridge = bridgeThat();
    const agent = await createServeAgent(opts, async () => bridge);
    if (!agent.ok) throw new Error('expected an agent');
    agent.shutdown();
    expect(bridge.shutdown).toHaveBeenCalled();
  });
});

describe('serve wires the dispatcher it built', () => {
  /**
   * A source gate, because `serve.ts` reaches the main process through
   * `await import(urlFor(...))` by file URL and there is no seam a unit
   * test can hold. The defect was one property in one object literal:
   * `chatDispatcher: () => null`.
   */
  it('does not hand the API server a dispatcher that is always null', () => {
    const src = readFileSync(path.join(__dirname, 'serve.ts'), 'utf-8');
    const open = /new\s+[\w.]*ApiServer\(\s*\{/.exec(src);
    expect(open, 'no ApiServer construction in serve.ts').toBeTruthy();
    let depth = 0;
    const start = src.indexOf('{', open!.index + open![0].length - 1);
    let literal = '';
    for (let i = start; i < src.length; i++) {
      if (src[i] === '{') depth++;
      else if (src[i] === '}' && --depth === 0) {
        literal = src.slice(start, i + 1);
        break;
      }
    }
    expect(literal).toMatch(/\bchatDispatcher\s*:/);
    // The other half of a runner you can use: watching what it does.
    expect(literal, 'serve must hand over its event subscription').toMatch(
      /\bagentEvents\s*:/
    );
    expect(literal).not.toMatch(/agentEvents\s*:\s*\(\)\s*=>\s*null/);
    // And stopping it, which until this existed meant killing the process.
    expect(literal, 'serve must hand over a way to stop the turn').toMatch(
      /\babortTurn\s*:/
    );
    // And what it cost: the CLI builds a real SpendManager over its own
    // audit log, and /v1/spend was a permanent 503 without it.
    // Anchored to the PROPERTY: the ternary that replaced it ends in
    // `agent.spend : null`, which a loose pattern reads as the defect.
    expect(literal).not.toMatch(/^\s*spend\s*:\s*null\s*,/m);
    expect(literal).not.toMatch(/chatDispatcher\s*:\s*\(\)\s*=>\s*null/);
  });
});
