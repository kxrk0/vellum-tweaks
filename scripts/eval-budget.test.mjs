import { describe, it, expect } from 'vitest';
import { RunMeter, SweepBudget, usageCostUsd } from './eval-budget.mjs';

// deepseek-flash as the catalogue states it (src/main/providers/deepseek.ts).
const flash = { inputCostPerMTok: 0.3, outputCostPerMTok: 1.2, cacheHitDiscount: 0.02 };

describe('usageCostUsd', () => {
  it('bills a cache read at the discounted rate, not as a miss', () => {
    // 1M in, 900k of it cached, 10k out: 100k × 0.3 + 900k × 0.006 + 10k × 1.2 per million.
    expect(usageCostUsd({ inputTokens: 1_000_000, cacheReadTokens: 900_000, outputTokens: 10_000 }, flash)).toBeCloseTo(0.0474, 6);
  });

  it('is null for a model with no metered price', () => {
    expect(usageCostUsd({ inputTokens: 10 }, null)).toBeNull();
    expect(usageCostUsd({ inputTokens: 10 }, { inputCostPerMTok: null, outputCostPerMTok: null })).toBeNull();
  });
});

describe('RunMeter', () => {
  const line = (o) => JSON.stringify(o) + '\n';

  it("counts the parent's and every child agent's usage, across split chunks", () => {
    const m = new RunMeter();
    const stream =
      line({ type: 'model-pricing', ...flash }) +
      line({ type: 'token-usage', inputTokens: 1_000_000, outputTokens: 0, cacheReadTokens: 0 }) +
      line({ type: 'subagent-event', subagentId: 's1', event: { type: 'token-usage', inputTokens: 1_000_000, outputTokens: 0 } });
    const cut = Math.floor(stream.length / 2);
    m.feed(stream.slice(0, cut));
    m.feed(stream.slice(cut));
    expect(m.costUsd()).toBeCloseTo(0.6, 6);
  });

  it('knows no cost until the price has arrived', () => {
    const m = new RunMeter();
    m.feed(line({ type: 'token-usage', inputTokens: 5, outputTokens: 5 }));
    expect(m.costUsd()).toBeNull();
  });
});

describe('SweepBudget', () => {
  it('starts a run only with room for the dearest one so far', () => {
    const b = new SweepBudget(0.2, 0.03);
    expect(b.roomForAnother()).toBe(true);
    b.settle(0.05);
    b.settle(0.09);
    // 0.14 spent, and a run has cost 0.09: another could reach 0.23.
    expect(b.roomForAnother()).toBe(false);
  });

  it('stops a live run at the cap', () => {
    const b = new SweepBudget(0.2, 0.03);
    b.settle(0.15);
    expect(b.overWith(0.049)).toBe(false);
    expect(b.overWith(0.05)).toBe(true);
  });

  it('stops before the next turn when one as dear as the dearest would cross the cap', () => {
    // Usage lands when a turn ENDS: checking on arrival alone let one run
    // overshoot a $0.075 cap to $0.078.
    const m = new RunMeter();
    const turn = (inputTokens, outputTokens) => JSON.stringify({ type: 'token-usage', inputTokens, outputTokens, cacheReadTokens: 0 }) + '\n';
    m.feed(JSON.stringify({ type: 'model-pricing', ...flash }) + '\n');
    m.feed(turn(10_000, 5_000)); // $0.009
    m.feed(turn(10_000, 20_000)); // $0.027
    expect(m.dearestTurnUsd).toBeCloseTo(0.027, 6);
    const b = new SweepBudget(0.075, 0.03);
    // $0.036 so far: another $0.027 turn reaches $0.063 — still under.
    expect(b.overWith(m.costUsd(), m.dearestTurnUsd)).toBe(false);
    m.feed(turn(10_000, 5_000)); // $0.045 so far, and $0.072 with one more
    expect(b.overWith(m.costUsd(), m.dearestTurnUsd)).toBe(false);
    m.feed(turn(10_000, 1_000)); // $0.0492, and $0.0762 with one more
    expect(b.overWith(m.costUsd(), m.dearestTurnUsd)).toBe(true);
  });
});
