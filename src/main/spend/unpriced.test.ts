import { describe, it, expect, vi, afterAll } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

// A real directory. `/tmp/...` resolves to `C:	mp\...` on Windows and the
// subdirectory was never created, so every `setLimits` here rejected — into
// nothing, because the call was not awaited — and the price table under test
// was never actually applied.
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'vellum-spend-'));
afterAll(() => fs.rmSync(userData, { recursive: true, force: true }));

vi.mock('electron', () => ({ app: { getPath: () => userData } }));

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

async function managerOver(records: AuditLLMRequest[]): Promise<SpendManager> {
  const log = { list: async () => records } as unknown as LLMAuditLog;
  const m = new SpendManager(log);
  await m.setLimits({
    warnThreshold: 0.8,
    priceTable: { [PRICED]: { input: 10, output: 30 } },
  });
  return m;
}

describe('spend in USD', () => {
  it('counts what it can price', async () => {
    const usage = await (await managerOver([record(PRICED, 1_000_000, 0)])).computeUsage();
    expect(usage.todayUsd).toBe(10);
    expect(usage.unpricedTokens).toBe(0);
  });

  it('does not price an unpriced model at zero', async () => {
    const m = await managerOver([
      record(PRICED, 1_000_000, 0),
      record(UNPRICED, 400_000, 100_000),
    ]);
    const usage = await m.computeUsage();

    // The priced half still reads as itself...
    expect(usage.todayUsd).toBe(10);
    // ...and the rest is reported as unknown rather than folded in as free.
    expect(usage.unpricedTokens).toBe(500_000);
    expect(usage.unpricedModels).toContain(UNPRICED);
  });

  it('says nothing about dollars when nothing is priced', async () => {
    const m = new SpendManager({ list: async () => [record(UNPRICED, 10, 10)] } as unknown as LLMAuditLog);
    await m.setLimits({ warnThreshold: 0.8 });
    const usage = await m.computeUsage();
    expect(usage.todayUsd).toBeUndefined();
    expect(usage.unpricedTokens).toBeUndefined();
  });
});
