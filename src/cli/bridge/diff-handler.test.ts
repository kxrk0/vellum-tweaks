import { describe, it, expect, vi } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { stripComments } from '@shared/strip-comments';
import { createDiffHandler, unattendedDiffDecision } from './diff-handler';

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

/**
 * Nobody answers a write on `vellum serve`. The bridge sent every write to the
 * y/N prompt above whether or not a person could see it, so a runner's task
 * called `write_to_file` and waited — found live, a task that was still
 * "running" four minutes after the model said it was creating the file.
 */
describe('a write with nobody to approve it', () => {
  it('is applied, except in ask mode', () => {
    expect(unattendedDiffDecision('agent')).toBe('apply');
    expect(unattendedDiffDecision('debug')).toBe('apply');
    expect(unattendedDiffDecision('ask')).toBe('reject');
  });

  const source = (rel: string): string =>
    stripComments(fs.readFileSync(path.join(__dirname, rel), 'utf8'));

  it('is how the unattended bridge answers, before the prompt', () => {
    const src = source('agent-bridge.ts');
    const at = src.indexOf('if (opts.unattended) {');
    expect(at, 'the unattended branch of the diff queue moved').toBeGreaterThan(0);
    expect(src.slice(at, at + 200)).toMatch(/unattendedDiffDecision\(modeId\)/);
    expect(at).toBeLessThan(src.indexOf('await diff.request('));
  });

  it('is how `vellum task` answers', () => {
    expect(source('../sub-commands/task.ts')).toMatch(/decision:\s*unattendedDiffDecision\(modeId\)/);
  });
});
