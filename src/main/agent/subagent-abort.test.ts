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

function managerOver(): SubagentManager {
  const deps = {
    provider: { id: 'anthropic' },
    apiKey: 'k',
    model: 'claude-opus-5',
    workspace: { getRoot: () => null },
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
