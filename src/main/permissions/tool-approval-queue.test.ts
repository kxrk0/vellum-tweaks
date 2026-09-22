import { describe, it, expect, vi } from 'vitest';
import { ToolApprovalQueue } from './tool-approval-queue';
import type { PermissionEngine } from './permission-engine';

vi.mock('electron', () => ({ BrowserWindow: class {} }));

function makeMainWindow() {
  const sent: Array<{ channel: string; payload: unknown }> = [];
  const closedListeners: Array<() => void> = [];
  return {
    sent,
    triggerClosed: () => closedListeners.forEach((fn) => fn()),
    win: {
      isDestroyed: vi.fn(() => false),
      webContents: { send: vi.fn((channel: string, payload: unknown) => sent.push({ channel, payload })) },
      on: vi.fn((event: string, fn: () => void) => { if (event === 'closed') closedListeners.push(fn); }),
    } as unknown as import('electron').BrowserWindow,
  };
}

const BASE_REQUEST = {
  toolName: 'Bash',
  summary: 'Run: git status',
  destructive: false,
  capability: 'shell' as const,
};

describe('ToolApprovalQueue', () => {
  it('request() broadcasts IPC.ToolApproval.Request; resolve() settles with the matching id', async () => {
    const { win, sent } = makeMainWindow();
    const q = new ToolApprovalQueue(win);

    const promise = q.request(BASE_REQUEST);

    expect(sent).toHaveLength(1);
    expect(sent[0]!.channel).toBe('tool-approval:request');
    const broadcast = sent[0]!.payload as { id: string; toolName: string };
    expect(broadcast.id).toBeTruthy();
    expect(broadcast.toolName).toBe('Bash');

    q.resolve({ id: broadcast.id, decision: 'allow' });
    const result = await promise;
    expect(result.decision).toBe('allow');
    expect(result.id).toBe(broadcast.id);
  });

  it('resolve() with a stale id is a silent no-op', () => {
    const { win } = makeMainWindow();
    const q = new ToolApprovalQueue(win);
    expect(() => q.resolve({ id: 'ghost-id', decision: 'deny' })).not.toThrow();
  });

  it('window already destroyed at request() time → resolves immediately with decision: deny', async () => {
    const { win, sent } = makeMainWindow();
    (win.isDestroyed as ReturnType<typeof vi.fn>).mockReturnValue(true);
    const q = new ToolApprovalQueue(win);

    const result = await q.request(BASE_REQUEST);
    expect(result.decision).toBe('deny');
    // Destroyed window path doesn't add to pending, no IPC broadcast
    expect(sent).toHaveLength(0);
    expect(q.pendingCount()).toBe(0);
  });

  it('dispose() denies all pending requests', async () => {
    const { win } = makeMainWindow();
    const q = new ToolApprovalQueue(win);

    const p1 = q.request(BASE_REQUEST);
    const p2 = q.request({ ...BASE_REQUEST, toolName: 'WebFetch' });
    expect(q.pendingCount()).toBe(2);

    q.dispose();

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.decision).toBe('deny');
    expect(r2.decision).toBe('deny');
    expect(q.pendingCount()).toBe(0);
  });

  it('PermissionEngine in bypass-permissions mode → request() short-circuits with allow, no IPC broadcast', async () => {
    const { win, sent } = makeMainWindow();
    const q = new ToolApprovalQueue(win);

    const engine = { getMode: () => 'bypass-permissions' } as unknown as PermissionEngine;
    q.setPermissionEngine(engine);

    const result = await q.request(BASE_REQUEST);
    expect(result.decision).toBe('allow');
    expect(sent).toHaveLength(0);
    expect(q.pendingCount()).toBe(0);
  });

  it('a seatbelt ask in bypass-permissions mode is NOT auto-allowed — it reaches the renderer', async () => {
    // The engine asks in bypass mode only when the danger or egress gate
    // fired; auto-allowing those turned both into no-ops in the default mode.
    const { win, sent } = makeMainWindow();
    const q = new ToolApprovalQueue(win);
    q.setPermissionEngine({ getMode: () => 'bypass-permissions' } as unknown as PermissionEngine);

    const pending = q.request({ ...BASE_REQUEST, seatbelt: true, reason: 'Destructive command detected' });
    expect(sent).toHaveLength(1);
    expect(q.pendingCount()).toBe(1);

    q.resolve({ id: (sent[0]!.payload as { id: string }).id, decision: 'deny' });
    expect((await pending).decision).toBe('deny');
  });

  it('PermissionEngine in ask mode → request() goes through normal flow and broadcasts', async () => {
    const { win, sent } = makeMainWindow();
    const q = new ToolApprovalQueue(win);

    const engine = { getMode: () => 'ask' } as unknown as PermissionEngine;
    q.setPermissionEngine(engine);

    const promise = q.request(BASE_REQUEST);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.channel).toBe('tool-approval:request');

    const id = (sent[0]!.payload as { id: string }).id;
    q.resolve({ id, decision: 'allow' });
    const result = await promise;
    expect(result.decision).toBe('allow');
  });
});
