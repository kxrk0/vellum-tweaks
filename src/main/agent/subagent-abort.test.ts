import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => '/tmp/vellum-subagent-abort-test' } }));

/**
 * Stand-in for the child Agent: `sendMessage` does not settle until something
 * calls `abort()`, which is exactly the shape of a subagent mid-run. Defined
 * inside `vi.hoisted` because the module mock below is hoisted above it.
 */
const { FakeAgent } = vi.hoisted(() => {
  class FakeAgent {
    static last: FakeAgent | null = null;
    aborted = false;
    sendMessageCalls = 0;
    externalSourceThisTurn: string | null = null;
    private release: (() => void) | null = null;
    constructor(public deps: unknown) {
      FakeAgent.last = this;
    }
    on(_cb: (e: unknown) => void): void {}
    getHistory(): unknown[] {
      return [];
    }
    sendMessage(): Promise<void> {
      this.sendMessageCalls++;
      return new Promise<void>((resolve) => {
        this.release = resolve;
      });
    }
    abort(): void {
      this.aborted = true;
      this.release?.();
    }
    /** The child finishing on its own, with no abort involved. */
    finish(): void {
      this.release?.();
    }
  }
  return { FakeAgent };
});

vi.mock('./agent', () => ({ Agent: FakeAgent }));
vi.mock('./agent-defs', () => ({
  loadAgentDefs: async () => [
    { name: 'explore', mode: 'ask', instructions: 'look around', tools: [], description: '' },
  ],
  resolveAgent: (_name: string, defs: unknown[]) => defs[0],
}));

import { SubagentManager } from './subagent-manager';
import type { AgentDeps } from './agent';
import type { BrowserWindow } from 'electron';

/**
 * Stop must reach the children.
 *
 * `new_task` is awaited inside the parent's tool loop, so while a child runs
 * the parent turn is parked on it. `Agent.abort()` sets the parent's flag and
 * aborts the parent's own request — and nothing else. The child kept
 * streaming, kept calling write tools (auto-applied, since bypass-permissions
 * is this app's default mode) and kept spending, for up to its five-minute
 * timeout, with the parent's turn pending behind it.
 */

/** Every hook event the dispatch fired, in order. */
const fired = vi.fn(async () => null);

function managerOver(): SubagentManager {
  const deps = {
    provider: { id: 'anthropic' },
    apiKey: 'k',
    model: 'claude-opus-5',
    workspace: { getRoot: () => null },
    hooks: { fire: fired },
    // Required on the real thing, and a child's tools are now narrowed to
    // the parent's so it can never hold one this host removed.
    tools: [],
  } as unknown as AgentDeps;
  return new SubagentManager(
    () => deps,
    { isDestroyed: () => true } as unknown as BrowserWindow
  );
}

beforeEach(() => {
  FakeAgent.last = null;
});

describe('a subagent and the turn that dispatched it', () => {
  it('stops when the parent turn is aborted', async () => {
    const mgr = managerOver();
    const parent = new AbortController();

    const dispatched = mgr.dispatch('explore', 'survey the repo', undefined, 'tu1', parent.signal);
    // Let dispatch reach `agent.sendMessage`.
    await vi.waitFor(() => expect(FakeAgent.last?.sendMessageCalls).toBe(1));

    parent.abort();

    await expect(dispatched).resolves.toMatchObject({ ok: false, reason: 'aborted' });
    expect((await dispatched).message).toMatch(/stopped|aborted/i);
    expect(FakeAgent.last!.aborted).toBe(true);
    expect(mgr.list()[0]?.status).toBe('aborted');
  });

  it('never starts one for a turn that is already over', async () => {
    const mgr = managerOver();
    const parent = new AbortController();
    parent.abort();

    const result = await mgr.dispatch('explore', 'survey', undefined, 'tu1', parent.signal);

    expect(result).toMatchObject({ ok: false, reason: 'aborted' });
    expect(result.message).toMatch(/stopped|aborted/i);
    expect(FakeAgent.last?.sendMessageCalls ?? 0).toBe(0);
  });

  it('is unaffected when no signal is threaded through', async () => {
    const mgr = managerOver();

    const dispatched = mgr.dispatch('explore', 'survey');
    await vi.waitFor(() => expect(FakeAgent.last?.sendMessageCalls).toBe(1));
    FakeAgent.last!.finish();

    await expect(dispatched).resolves.toMatchObject({ ok: true });
    expect((await dispatched).message).toMatch(/no explicit result/i);
    expect(FakeAgent.last!.aborted).toBe(false);
  });
});

/**
 * The lifecycle events the settings panel has always offered.
 *
 * `HookEvent` declares twenty-one events and `HooksTab` lists every one of
 * them in its dropdown; nine had a producer. A user who picked SubagentStart
 * or SubagentEnd wrote an automation that silently never ran, with nothing
 * anywhere to say so.
 */
describe('a dispatched subagent announces itself', () => {
  beforeEach(() => fired.mockClear());

  it('fires SubagentStart with the agent type as the matcher probe', async () => {
    const mgr = managerOver();
    void mgr.dispatch('explore', 'look', undefined, 't1');
    await Promise.resolve();
    await Promise.resolve();

    const start = fired.mock.calls.find((c) => c[0] === 'SubagentStart');
    expect(start, 'nothing announced the child').toBeDefined();
    // `HookManager.matches` probes `name`, so this is what a matcher sees.
    expect((start![1] as { name: string }).name).toBe('explore');
    expect((start![1] as { prompt: string }).prompt).toBe('look');
  });

  it('fires SubagentEnd once the child has settled, whichever way it ended', async () => {
    // The aborted exit, which is the one that returns early and would have
    // been missed by anything placed on the ordinary outcome path.
    const mgr = managerOver();
    const parent = new AbortController();
    const dispatched = mgr.dispatch('explore', 'look', undefined, 't1', parent.signal);
    await vi.waitFor(() => expect(FakeAgent.last?.sendMessageCalls).toBe(1));

    expect(
      fired.mock.calls.some((c) => c[0] === 'SubagentEnd'),
      'it ended before it ran',
    ).toBe(false);

    parent.abort();
    await dispatched;

    const end = fired.mock.calls.find((c) => c[0] === 'SubagentEnd');
    expect(end, 'the child settled and said nothing').toBeDefined();
    expect((end![1] as { name: string }).name).toBe('explore');
    expect((end![1] as { status: string }).status).toBe('aborted');
  });
});

describe('a subagent that read external content', () => {
  it('hands the parent that fact, so the parent egress gate arms', async () => {
    const mgr = managerOver();
    const dispatched = mgr.dispatch('explore', 'read the docs');
    await vi.waitFor(() => expect(FakeAgent.last?.sendMessageCalls).toBe(1));
    FakeAgent.last!.externalSourceThisTurn = 'web_fetch_markdown https://docs.example.test';
    FakeAgent.last!.finish();
    expect((await dispatched).untrustedSource).toContain('https://docs.example.test');
  });

  it('says nothing when the child read nothing external', async () => {
    const mgr = managerOver();
    const dispatched = mgr.dispatch('explore', 'survey');
    await vi.waitFor(() => expect(FakeAgent.last?.sendMessageCalls).toBe(1));
    FakeAgent.last!.finish();
    expect((await dispatched).untrustedSource).toBeUndefined();
  });
});
