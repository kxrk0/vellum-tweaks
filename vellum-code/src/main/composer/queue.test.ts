import { describe, it, expect, vi } from 'vitest';
import { ComposerQueue } from './queue';
import type { ComposerPlan } from '@shared/types';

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

const SAMPLE_PLAN: ComposerPlan = {
  title: 'Add auth middleware',
  summary: 'Adds JWT auth middleware to all protected routes.',
  steps: [{ description: 'Create middleware file', files: [] }],
};

describe('ComposerQueue', () => {
  it('request(plan) broadcasts IPC.Composer.Request with id+plan; resolve(id, decision) settles the promise', async () => {
    const { win, sent } = makeMainWindow();
    const q = new ComposerQueue(win);

    const promise = q.request(SAMPLE_PLAN);

    expect(sent).toHaveLength(1);
    expect(sent[0]!.channel).toBe('composer:request');
    const broadcast = sent[0]!.payload as { id: string; plan: ComposerPlan };
    expect(broadcast.id).toBeTruthy();
    expect(broadcast.plan.title).toBe('Add auth middleware');

    q.resolve(broadcast.id, { kind: 'apply' });
    const result = await promise;
    expect(result.kind).toBe('apply');
  });

  it('resolve() with a stale id is a silent no-op', () => {
    const { win } = makeMainWindow();
    const q = new ComposerQueue(win);
    expect(() => q.resolve('stale-id', { kind: 'reject' })).not.toThrow();
  });

  it('window already destroyed at request() time → resolves immediately with kind: reject', async () => {
    const { win, sent } = makeMainWindow();
    (win.isDestroyed as ReturnType<typeof vi.fn>).mockReturnValue(true);
    const q = new ComposerQueue(win);

    const result = await q.request(SAMPLE_PLAN);
    expect(result.kind).toBe('reject');
    expect(sent).toHaveLength(0);
    expect(q.pendingCount()).toBe(0);
  });

  it('dispose() rejects all in-flight requests with kind: reject', async () => {
    const { win } = makeMainWindow();
    const q = new ComposerQueue(win);

    const p1 = q.request(SAMPLE_PLAN);
    const p2 = q.request({ ...SAMPLE_PLAN, title: 'Another plan' });
    expect(q.pendingCount()).toBe(2);

    q.dispose();

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.kind).toBe('reject');
    expect(r2.kind).toBe('reject');
    expect(q.pendingCount()).toBe(0);
  });
});
