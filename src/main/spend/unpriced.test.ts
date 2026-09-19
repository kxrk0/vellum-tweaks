import { describe, it, expect, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => '/tmp/vellum-spend-test' } }));

import { SpendManager } from './spend-manager';
import type { LLMAuditLog } from '../privacy/llm-audit-log';
import type { AuditLLMRequest } from '@shared/types';

/**
 * A model missing from the price table costs an unknown amount, not zero.
 *
 * `estimateUsd` returned 0 for it, and the aggregate was published whenever a
 * price table merely EXISTED rather than when it covered the traffic. So a
 * user who priced the two Anthropic models they tried once and then did all
 * their work on Ollama Cloud and OpenRouter — this repo's own measurement of
 * real usage: 500 requests, 100% those two, 0% Anthropic — read "$0.00 today"
 * at 28px after a day of real spending.
 *
 * `breakdownByModel` in the same file has always got this right: it leaves
 * `usd` undefined for an unpriced model.
 */

const PRICED = 'claude-opus-5';
const UNPRICED = 'qwen3-coder';

function record(model: string, input: number, output: number): AuditLLMRequest {
  return {
    id: Math.random().toString(16).slice(2),
    ts: Date.now(),
    provider: 'anthropic',
    model,
    inputTokens: input,
    outputTokens: output,
    redactionCount: 0,
    userMessageSha256: 'x',
    status: 'ok',
  } as AuditLLMRequest;
}

function managerOver(records: AuditLLMRequest[]): SpendManager {
  const log = { list: async () => records } as unknown as LLMAuditLog;
  const m = new SpendManager(log);
  m.setLimits({
    warnThreshold: 0.8,
    priceTable: { [PRICED]: { input: 10, output: 30 } },
  });
  return m;
}

describe('spend in USD', () => {
  it('counts what it can price', async () => {
    const usage = await managerOver([record(PRICED, 1_000_000, 0)]).computeUsage();
    expect(usage.todayUsd).toBe(10);
    expect(usage.unpricedTokens).toBe(0);
  });

  it('does not price an unpriced model at zero', async () => {
    const usage = await managerOver([
      record(PRICED, 1_000_000, 0),
      record(UNPRICED, 400_000, 100_000),
    ]).computeUsage();

    // The priced half still reads as itself...
    expect(usage.todayUsd).toBe(10);
    // ...and the rest is reported as unknown rather than folded in as free.
    expect(usage.unpricedTokens).toBe(500_000);
    expect(usage.unpricedModels).toContain(UNPRICED);
  });

  it('says nothing about dollars when nothing is priced', async () => {
    const m = new SpendManager({ list: async () => [record(UNPRICED, 10, 10)] } as unknown as LLMAuditLog);
    m.setLimits({ warnThreshold: 0.8 });
    const usage = await m.computeUsage();
    expect(usage.todayUsd).toBeUndefined();
    expect(usage.unpricedTokens).toBeUndefined();
  });
});
