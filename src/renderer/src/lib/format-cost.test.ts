// @vitest-environment node
// This file asserts on pure functions and never touches the DOM, so it
// skips the jsdom environment. See `jsdom-gaps.test.ts` for what that
// environment provides when a file does need it.
import { describe, it, expect } from 'vitest';
import { formatSpendCost, formatTokenCount, taskUsageUsd } from './format-cost';

describe('a task’s usage', () => {
  it('reads a token count at a glance', () => {
    expect([912, 18_240, 1_400_000].map(formatTokenCount)).toEqual(['912', '18.2K', '1.4M']);
  });

  it('prices it from the user’s own table, and not at all for a model the table does not know', () => {
    const table = { 'deepseek-flash': { input: 0.3, output: 1.2 } };
    expect(taskUsageUsd({ inputTokens: 2_000_000, outputTokens: 500_000, model: 'deepseek-flash' }, table)).toBeCloseTo(1.2);
    expect(taskUsageUsd({ inputTokens: 1, outputTokens: 1, model: 'gpt-oss:120b' }, table)).toBeUndefined();
    expect(taskUsageUsd({ inputTokens: 1, outputTokens: 1, model: 'deepseek-flash' }, undefined)).toBeUndefined();
  });
});

describe('formatSpendCost', () => {
  it('returns null when the cost is unknown (no price table) — tokens shown alone', () => {
    expect(formatSpendCost(undefined)).toBeNull();
  });

  it('shows $0.00 for a known-free (local) model', () => {
    expect(formatSpendCost(0)).toBe('$0.00');
  });

  it('shows <$0.01 for a sub-cent cost', () => {
    expect(formatSpendCost(0.004)).toBe('<$0.01');
    expect(formatSpendCost(0.0099)).toBe('<$0.01');
  });

  it('shows two-decimal dollars at and above one cent', () => {
    expect(formatSpendCost(0.01)).toBe('$0.01');
    expect(formatSpendCost(1.5)).toBe('$1.50');
    expect(formatSpendCost(12.345)).toBe('$12.35'); // rounds
  });
});
