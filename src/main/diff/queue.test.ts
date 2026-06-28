import { describe, it, expect, vi } from 'vitest';
import { DiffApprovalQueue } from './queue';
import type { PermissionEngine } from '../permissions/permission-engine';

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

const BASE_PAYLOAD = {
  path: 'src/index.ts',
  current: 'const x = 1;',
  proposed: 'const x = 2;',
  kind: 'overwrite' as const,
};

describe('DiffApprovalQueue', () => {
  it('request() broadcasts IPC.Diff.Request with a generated id; resolve() settles the promise', async () => {
    const { win, sent } = makeMainWindow();
    const q = new DiffApprovalQueue(win);

    const promise = q.request(BASE_PAYLOAD);

    expect(sent).toHaveLength(1);
    expect(sent[0]!.channel).toBe('diff:request');
    const broadcast = sent[0]!.payload as { id: string; path: string };
    expect(broadcast.id).toBeTruthy();
    expect(broadcast.path).toBe('src/index.ts');

    q.resolve({ id: broadcast.id, decision: 'apply' });
    const result = await promise;
    expect(result.decision).toBe('apply');
    expect(result.id).toBe(broadcast.id);
  });

  it('resolve() with a stale id is a silent no-op', () => {
    const { win } = makeMainWindow();
    const q = new DiffApprovalQueue(win);
    // Should not throw
    expect(() => q.resolve({ id: 'nonexistent-id', decision: 'apply' })).not.toThrow();
  });

  it('pendingCount() reflects the number of in-flight requests', async () => {
    const { win, sent } = makeMainWindow();
    const q = new DiffApprovalQueue(win);

    expect(q.pendingCount()).toBe(0);
    const p1 = q.request(BASE_PAYLOAD);
    expect(q.pendingCount()).toBe(1);
    const p2 = q.request({ ...BASE_PAYLOAD, path: 'other.ts' });
    expect(q.pendingCount()).toBe(2);

    const id1 = (sent[0]!.payload as { id: string }).id;
    q.resolve({ id: id1, decision: 'reject' });
    await p1;
    expect(q.pendingCount()).toBe(1);

    const id2 = (sent[1]!.payload as { id: string }).id;
    q.resolve({ id: id2, decision: 'reject' });
    await p2;
    expect(q.pendingCount()).toBe(0);
  });

  it('window already destroyed at request() time → resolves immediately with decision: reject', async () => {
    const { win, sent } = makeMainWindow();
    (win.isDestroyed as ReturnType<typeof vi.fn>).mockReturnValue(true);
    const q = new DiffApprovalQueue(win);

    const result = await q.request(BASE_PAYLOAD);
    expect(result.decision).toBe('reject');
    // No IPC broadcast when window is destroyed
    expect(sent).toHaveLength(0);
    // Pending map must be empty — promise was resolved inline
    expect(q.pendingCount()).toBe(0);
  });

  it('dispose() rejects all pending requests with decision: reject', async () => {
    const { win } = makeMainWindow();
    const q = new DiffApprovalQueue(win);

    const p1 = q.request(BASE_PAYLOAD);
    const p2 = q.request({ ...BASE_PAYLOAD, path: 'b.ts' });
    expect(q.pendingCount()).toBe(2);

    q.dispose();

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.decision).toBe('reject');
    expect(r2.decision).toBe('reject');
    expect(q.pendingCount()).toBe(0);
  });

  it('with PermissionEngine in accept-edits mode → request() resolves immediately with apply, no IPC broadcast', async () => {
    const { win, sent } = makeMainWindow();
    const q = new DiffApprovalQueue(win);

    const engine = { shouldAutoApproveDiff: () => true } as unknown as PermissionEngine;
    q.setPermissionEngine(engine);

    const result = await q.request(BASE_PAYLOAD);
    expect(result.decision).toBe('apply');
    expect(sent).toHaveLength(0);
    expect(q.pendingCount()).toBe(0);
  });
});
