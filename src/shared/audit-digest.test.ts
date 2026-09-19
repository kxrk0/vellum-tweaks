import { describe, it, expect } from 'vitest';
import { digestRequests } from './audit-digest';
import type { AuditLLMRequest } from './types';

/**
 * The request log had no reader.
 *
 * `LLMAuditLog` records every outbound call — provider, model, tokens, what
 * the provider said about its cache, and the normalised shape of whatever
 * went wrong — and `llm-audit:list` has been in `KNOWN_DOORLESS` the whole
 * time: a channel with a handler, a preload bridge and a `host.ts` mirror,
 * and nothing on screen that calls it. `/pulse` shows an hour of totals; the
 * log itself, 3,380 records on this machine, could only be read by opening
 * the JSONL by hand.
 *
 * This is the fold that makes it sayable. Kept pure and in `shared` because
 * the numbers are the same wherever they are printed, and because the
 * interesting ones — the input:output ratio, the cache share, which model
 * is failing — are arithmetic over records, not a view.
 */

const req = (over: Partial<AuditLLMRequest> = {}): AuditLLMRequest =>
  ({
    id: Math.random().toString(16).slice(2),
    ts: Date.now(),
    provider: 'anthropic',
    model: 'claude-x',
    redactionCount: 0,
    userMessageSha256: 'abc',
    status: 'ok',
    ...over,
  }) as AuditLLMRequest;

describe('digestRequests', () => {
  it('says nothing was recorded rather than dividing by zero', () => {
    const d = digestRequests([]);
    expect(d.count).toBe(0);
    expect(d.ratio).toBeNull();
    expect(d.cacheShare).toBeNull();
    expect(d.models).toEqual([]);
  });

  /**
   * The number this harness is shaped by: it reads far more than it writes,
   * so the thing worth optimising is what the model is SHOWN.
   */
  it('reports the input-to-output ratio', () => {
    const d = digestRequests([
      req({ inputTokens: 900, outputTokens: 10 }),
      req({ inputTokens: 100, outputTokens: 10 }),
    ]);
    expect(d.inputTokens).toBe(1000);
    expect(d.outputTokens).toBe(20);
    expect(d.ratio).toBe(50);
  });

  /**
   * `cacheReadTokens` is undefined when the provider said nothing about
   * caching, which is a different fact from a zero-token hit — and only the
   * second explains a bill. The share is over the records that ANSWERED,
   * and the ones that did not are counted separately rather than folded in
   * as misses.
   */
  it('separates a cache miss from a provider that never mentions caching', () => {
    const d = digestRequests([
      req({ inputTokens: 100, cacheReadTokens: 80 }),
      req({ inputTokens: 100, cacheReadTokens: 0 }),
      req({ inputTokens: 100 }),
    ]);
    expect(d.cacheShare).toBe(0.4); // 80 of the 200 tokens that were answered for
    expect(d.cacheSilent).toBe(1);
  });

  it('counts failures and names the shapes they came in, commonest first', () => {
    const d = digestRequests([
      req({ status: 'error', errorShape: 'socket hang up' }),
      req({ status: 'error', errorShape: 'socket hang up' }),
      req({ status: 'error', errorShape: '<n> model not found' }),
      req({ status: 'ok' }),
    ]);
    expect(d.failed).toBe(3);
    expect(d.shapes).toEqual([
      { shape: 'socket hang up', count: 2 },
      { shape: '<n> model not found', count: 1 },
    ]);
  });

  /**
   * Ranked by failure rate, not by volume: the model you use most is the one
   * you already trust, so the one failing is the one worth seeing. A model
   * with a single request cannot carry a rate, so ties break on volume.
   */
  it('ranks models by how often they fail, not by how often they run', () => {
    const d = digestRequests([
      ...Array.from({ length: 10 }, () => req({ model: 'workhorse' })),
      req({ model: 'workhorse', status: 'error' }),
      req({ model: 'flaky', status: 'error' }),
      req({ model: 'flaky', status: 'error' }),
    ]);
    expect(d.models[0]).toMatchObject({ model: 'flaky', calls: 2, failed: 2 });
    expect(d.models[1]).toMatchObject({ model: 'workhorse', calls: 11, failed: 1 });
  });

  it('reports the window it covered, so a number has a period', () => {
    const d = digestRequests([req({ ts: 1_000 }), req({ ts: 5_000 }), req({ ts: 3_000 })]);
    expect(d.from).toBe(1_000);
    expect(d.to).toBe(5_000);
  });

  /**
   * A record with no token counts is not a free request — it is a request
   * whose usage chunk never arrived. Counting it as zero would quietly make
   * the ratio and the cache share lie, so it is reported.
   */
  it('counts the records that carry no usage at all', () => {
    const d = digestRequests([req({ inputTokens: 10, outputTokens: 1 }), req()]);
    expect(d.noUsage).toBe(1);
    expect(d.ratio).toBe(10);
  });
});
