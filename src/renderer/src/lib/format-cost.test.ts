// @vitest-environment node
// This file asserts on pure functions and never touches the DOM, so it
// skips the jsdom environment. See `jsdom-gaps.test.ts` for what that
// environment provides when a file does need it.
import { describe, it, expect } from 'vitest';
import { formatSpendCost } from './format-cost';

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
