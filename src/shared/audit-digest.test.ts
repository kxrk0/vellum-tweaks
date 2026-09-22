import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { stripComments } from './strip-comments';
import { digestRequests, MIN_CALLS_FOR_RATE } from './audit-digest';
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
   * you already trust, so the one failing is the one worth seeing.
   *
   * Among models that have been CALLED enough to carry a rate. This case used
   * to put `flaky` (2 of 2) above `workhorse` (1 of 11) and its own comment
   * conceded the problem — "a model with a single request cannot carry a
   * rate, so ties break on volume" — which handled the tie and not the
   * ranking. See `a failure rate needs a sample` below for what that cost on
   * the real log.
   */
  it('ranks models by how often they fail, once they have been run enough', () => {
    const d = digestRequests([
      ...Array.from({ length: 10 }, () => req({ model: 'workhorse' })),
      req({ model: 'workhorse', status: 'error' }),
      req({ model: 'flaky', status: 'error' }),
      req({ model: 'flaky', status: 'error' }),
    ]);
    expect(d.models[0]).toMatchObject({ model: 'workhorse', calls: 11, failed: 1, rated: true });
    expect(d.models[1]).toMatchObject({ model: 'flaky', calls: 2, failed: 2, rated: false });
  });

  it('ranks by rate among the rated, which is the rule the floor protects', () => {
    const d = digestRequests([
      ...Array.from({ length: 100 }, () => req({ model: 'workhorse' })),
      req({ model: 'workhorse', status: 'error' }),
      ...Array.from({ length: 5 }, () => req({ model: 'shaky' })),
      ...Array.from({ length: 5 }, () => req({ model: 'shaky', status: 'error' })),
    ]);
    expect(d.models[0]).toMatchObject({ model: 'shaky', failed: 5, calls: 10 });
    expect(d.models[1]).toMatchObject({ model: 'workhorse', failed: 1, calls: 101 });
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

/**
 * A rate over one call is not a rate.
 *
 * `models` is sorted by failure rate and `/requests` prints the first eight,
 * and the field's own doc says why: "the one you use most is the one you
 * already trust, so the one failing is the one worth seeing." The rule is
 * right and it had no sample floor, so a model tried ONCE that failed once
 * outranks everything.
 *
 * Measured over this machine's three audit logs on 2026-09-22 — 4,946
 * requests, 88 failures, 56 models, **37 of them with fewer than eight
 * calls**. All eight rows `/requests` printed were 100% over n<=5, and most of
 * those names do not exist: `ollama/default`, `ollama/glm-5.1`,
 * `ollama/deepseek-v4-flash:preview`, which is the `model <value> not found`
 * shape four lines above them in the same report. Typos and probes, ranked as
 * unreliable models.
 *
 * What the floor surfaces instead: `google/gemini-2.5-flash-lite` 4/28 at
 * 14.3%, `google/gemini-2.5-flash` 3/26 at 11.5% — and the two models this
 * install actually runs on, `gpt-oss:120b` at 9/2270 and `deepseek-flash` at
 * 9/1311, which were nowhere near the printed rows.
 *
 * Eight is `MIN_CALLS_FOR_HINT`'s number, from `telemetry/tool-metrics.ts`,
 * which solved this exact problem for tools: below it a rate is noise, and a
 * harness that says so on n=1 teaches its reader to ignore it.
 *
 * The small-sample models are NOT dropped. "I tried this name once and it
 * failed" is how a typo is spotted; they sort after the rated ones and carry
 * `rated: false` so a surface can say which is which.
 */
describe('a failure rate needs a sample', () => {
  const calls = (model: string, total: number, failed: number): AuditLLMRequest[] =>
    Array.from({ length: total }, (_, i) => ({
      id: `${model}-${i}`,
      ts: 1,
      provider: 'p',
      model,
      redactionCount: 0,
      userMessageSha256: 'x',
      status: i < failed ? ('error' as const) : ('success' as const),
      ...(i < failed ? { errorShape: 'boom' } : {}),
    })) as unknown as AuditLLMRequest[];

  it('ranks a well-sampled failure above a one-off', () => {
    const d = digestRequests([
      ...calls('tried-once', 1, 1),
      ...calls('real-problem', MIN_CALLS_FOR_RATE, 2),
    ]);
    expect(d.models[0]?.model).toBe('real-problem');
    expect(d.models[1]?.model).toBe('tried-once');
  });

  it('keeps the one-off, because that is how a typo shows', () => {
    const d = digestRequests([...calls('ollama/default', 1, 1), ...calls('workhorse', 50, 0)]);
    expect(d.models.map((m) => m.model)).toContain('ollama/default');
  });

  it('says which rows had enough calls to rate', () => {
    const d = digestRequests([
      ...calls('rated', MIN_CALLS_FOR_RATE, 1),
      ...calls('unrated', MIN_CALLS_FOR_RATE - 1, 1),
    ]);
    expect(d.models.find((m) => m.model === 'rated')?.rated).toBe(true);
    expect(d.models.find((m) => m.model === 'unrated')?.rated).toBe(false);
  });

  it('orders the rated ones by rate and the rest by how often they were tried', () => {
    // `probe-a` fails on both its calls and `probe-b` on one of five, so rate
    // order and call order DISAGREE here. Among rows with too little evidence
    // the only honest ordering left is how much of it there is.
    const d = digestRequests([
      ...calls('low-rate', 100, 1),
      ...calls('high-rate', 10, 5),
      ...calls('probe-a', 2, 2),
      ...calls('probe-b', 5, 1),
    ]);
    expect(d.models.map((m) => m.model)).toEqual([
      'high-rate',
      'low-rate',
      'probe-b',
      'probe-a',
    ]);
  });

  it('is exact at the floor', () => {
    const d = digestRequests([
      ...calls('at-floor', MIN_CALLS_FOR_RATE, 1),
      ...calls('below', MIN_CALLS_FOR_RATE - 1, 1),
    ]);
    expect(d.models.find((m) => m.model === 'at-floor')?.rated).toBe(true);
    expect(d.models.find((m) => m.model === 'below')?.rated).toBe(false);
  });

  it('leaves a perfect record below the failures', () => {
    // A model with no failures is not the one worth seeing, whatever its
    // sample. That was already true and stays true.
    const d = digestRequests([...calls('clean', 100, 0), ...calls('flaky', 20, 1)]);
    expect(d.models[0]?.model).toBe('flaky');
  });
});

/**
 * And the surface has to honour it.
 *
 * `/requests` printed the first eight rows of `models`, so the floor means
 * nothing unless that list is the RATED one. Read rather than driven: the
 * handler calls `window.api.llmAudit.list` and ends in a `CustomEvent`, and
 * the question here is which rows it chooses.
 */
describe('/requests prints the rated rows', () => {
  const src = stripComments(
    readFileSync(
      new URL('../renderer/src/lib/slash-commands.ts', import.meta.url),
      'utf8'
    )
  );

  it('filters on `rated` before it slices', () => {
    expect(src).toMatch(/d\.models\.filter\(\(m\) => m\.rated\)/);
    expect(src, 'the unfiltered slice is back').not.toMatch(/d\.models\.slice\(0, 8\)/);
  });

  it('prints the kinds and the shapeless count on their own axes', () => {
    // The GUARDS, not just the sentences: an `if (false)` around either block
    // leaves every asserted string in place inside code nothing reaches.
    expect(src, 'the kinds block is unreachable').toMatch(/if \(d\.kinds\.length > 0\)/);
    expect(src, 'the shapeless line is unreachable').toMatch(/if \(d\.shapeless\.count > 0\)/);
    expect(src).toMatch(/carried no shape/);
    // And the old collapse: one ranking holding shapes, kinds and `unknown`.
    expect(src, 'the fallback ranking is back').not.toMatch(/errorShape \?\? /);
  });

  it('says how many were left out, and why', () => {
    expect(src).toContain('MIN_CALLS_FOR_RATE');
    expect(src).toMatch(/too few to rate/);
    // The GUARD, not just the sentence: a mutant that replaced it with
    // `if (false)` left both strings in place inside a block nothing reaches.
    expect(src, 'the footer is unreachable').toMatch(/if \(unrated > 0\)/);
  });
});

/**
 * A classification is not a wall.
 *
 * `shapes` was built as `errorShape ?? errorKind ?? 'unknown'`, so one ranked
 * list held three different kinds of thing. `errorShape` is a MASKED MESSAGE
 * — `<n> model <value> not found` — which is a wall a reader can act on;
 * `errorKind` is a CLASSIFICATION — `rate-limit`, `auth`, `bad-request` —
 * which is a category; and `unknown` is neither, it is the absence of both.
 *
 * Measured over this machine's three logs on 2026-09-22, the report's top
 * line was:
 *
 *     walls, commonest first:
 *        40  unknown
 *        21  rate-limit
 *        16  bad-request
 *         4  <n> model <value> not found
 *
 * `errorShape` was first recorded at 2026-09-21T21:26, and of the 80 failures
 * carrying no shape, ZERO are after that moment. So the leading item in a
 * report about what is going wrong was forty rows that are older than the
 * field, named as though the harness had classified them and come up empty.
 *
 * Kinds are kept — dropping them would lose `21 rate-limit`, which is a real
 * fact — but on their own axis, and the shapeless count says WHEN its newest
 * row was, which is what lets a reader see at a glance that it is history.
 * The remedy `mine-transcripts.mjs` already took: "a wall is current or it is
 * history, and the count alone cannot tell them apart."
 */
describe('a shape, a kind and an absence are three things', () => {
  const fail = (over: Record<string, unknown>): AuditLLMRequest =>
    ({
      id: 'x',
      ts: 1_000,
      provider: 'p',
      model: 'm',
      redactionCount: 0,
      userMessageSha256: 'x',
      status: 'error',
      ...over,
    }) as unknown as AuditLLMRequest;

  it('keeps a classification out of the wall list', () => {
    const d = digestRequests([
      fail({ errorKind: 'rate-limit' }),
      fail({ errorShape: '<n> model <value> not found', errorKind: 'model-not-found' }),
    ]);
    expect(d.shapes).toEqual([{ shape: '<n> model <value> not found', count: 1 }]);
    expect(d.kinds).toEqual([{ kind: 'model-not-found', count: 1 }, { kind: 'rate-limit', count: 1 }]);
  });

  it('never invents the word unknown', () => {
    const d = digestRequests([fail({ errorKind: 'unknown' }), fail({})]);
    expect(d.shapes).toEqual([]);
    // A row with no kind at all is not the kind `unknown` either.
    expect(d.kinds).toEqual([{ kind: 'unknown', count: 1 }]);
  });

  it('counts the failures that carry no shape, and dates the newest', () => {
    const d = digestRequests([
      fail({ ts: 100, errorKind: 'rate-limit' }),
      fail({ ts: 900, errorKind: 'auth' }),
      fail({ ts: 500, errorShape: 'boom' }),
    ]);
    expect(d.shapeless).toEqual({ count: 2, lastTs: 900 });
  });

  it('says none rather than a zero-dated row when every failure had a shape', () => {
    const d = digestRequests([fail({ errorShape: 'boom' })]);
    expect(d.shapeless).toEqual({ count: 0, lastTs: null });
  });

  it('ranks both lists commonest first', () => {
    const d = digestRequests([
      fail({ errorShape: 'rare' }),
      fail({ errorShape: 'common' }),
      fail({ errorShape: 'common' }),
      fail({ errorKind: 'b' }),
      fail({ errorKind: 'a' }),
      fail({ errorKind: 'a' }),
    ]);
    expect(d.shapes.map((x) => x.shape)).toEqual(['common', 'rare']);
    expect(d.kinds.map((x) => x.kind)).toEqual(['a', 'b']);
  });

  it('counts a kind on a row that also carries a shape', () => {
    // The two are independent facts about one failure, not alternatives.
    const d = digestRequests([fail({ errorShape: 'boom', errorKind: 'auth' })]);
    expect(d.shapes).toEqual([{ shape: 'boom', count: 1 }]);
    expect(d.kinds).toEqual([{ kind: 'auth', count: 1 }]);
    expect(d.shapeless.count).toBe(0);
  });
});
