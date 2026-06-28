import { describe, it, expect, vi } from 'vitest';
import { createDiffHandler } from './diff-handler';

function basicRequest(path = 'src/foo.ts') {
  return {
    path,
    current: 'old',
    proposed: 'new',
    kind: 'overwrite' as const,
  };
}

describe('diff-handler', () => {
  it('queues a request until decideActive resolves it', async () => {
    const h = createDiffHandler();
    const p = h.request(basicRequest());
    expect(h.pendingCount()).toBe(1);
    expect(h.active()?.path).toBe('src/foo.ts');

    h.decideActive('apply');
    const result = await p;
    expect(result.decision).toBe('apply');
    expect(h.pendingCount()).toBe(0);
    expect(h.active()).toBe(null);
  });

  it('passes the edited body through when decision is edit', async () => {
    const h = createDiffHandler();
    const p = h.request(basicRequest());
    h.decideActive('edit', 'user-edited content');
    const result = await p;
    expect(result.decision).toBe('edit');
    expect(result.edited).toBe('user-edited content');
  });

  it('serialises multiple pending requests FIFO', async () => {
    const h = createDiffHandler();
    const a = h.request(basicRequest('a.ts'));
    const b = h.request(basicRequest('b.ts'));
    expect(h.pendingCount()).toBe(2);
    expect(h.active()?.path).toBe('a.ts');
    h.decideActive('apply');
    expect((await a).decision).toBe('apply');
    expect(h.active()?.path).toBe('b.ts');
    h.decideActive('reject');
    expect((await b).decision).toBe('reject');
  });

  it('bulkDecide drains the queue with the given decision', async () => {
    const h = createDiffHandler();
    const a = h.request(basicRequest('a.ts'));
    const b = h.request(basicRequest('b.ts'));
    h.bulkDecide('apply');
    expect((await a).decision).toBe('apply');
    expect((await b).decision).toBe('apply');
    expect(h.pendingCount()).toBe(0);
  });

  it('after bulk apply, future requests auto-resolve until reset', async () => {
    const h = createDiffHandler();
    h.bulkDecide('apply');
    const r = await h.request(basicRequest('c.ts'));
    expect(r.decision).toBe('apply');
  });

  it('emits an `on` callback on every queue change', async () => {
    const h = createDiffHandler();
    const spy = vi.fn();
    h.on(spy);
    const p = h.request(basicRequest());
    expect(spy).toHaveBeenLastCalledWith(expect.objectContaining({ path: 'src/foo.ts' }), 1);
    h.decideActive('reject');
    await p;
    expect(spy).toHaveBeenLastCalledWith(null, 0);
  });
});
