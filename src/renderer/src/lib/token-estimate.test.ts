// @vitest-environment node
// This file asserts on pure functions and never touches the DOM, so it
// skips the jsdom environment. See `jsdom-gaps.test.ts` for what that
// environment provides when a file does need it.
import { describe, it, expect } from 'vitest';
import { estimateTokens, estimateInputCostUsd, formatUsd } from './token-estimate';

describe('estimateTokens', () => {
  it('returns 0 for empty input', () => {
    expect(estimateTokens('')).toBe(0);
  });

  it('uses char/4 for short text where word count is similar', () => {
    expect(estimateTokens('hello world')).toBeGreaterThanOrEqual(2);
    expect(estimateTokens('hello world')).toBeLessThanOrEqual(4);
  });

  it('uses word count when many short tokens', () => {
    // 30 single-char tokens (60 chars with spaces). char/4 ~= 15 < 30.
    const text = 'a '.repeat(30).trim();
    expect(estimateTokens(text)).toBeGreaterThanOrEqual(30);
  });

  it('grows roughly linearly with length', () => {
    const small = estimateTokens('lorem ipsum dolor');
    const big = estimateTokens('lorem ipsum dolor '.repeat(100));
    expect(big).toBeGreaterThan(small * 50);
  });
});

describe('estimateInputCostUsd', () => {
  it('returns 0 when pricing is missing', () => {
    expect(estimateInputCostUsd(1_000, undefined)).toBe(0);
    expect(estimateInputCostUsd(1_000, null)).toBe(0);
  });

  it('scales linearly with tokens and per-million rate', () => {
    expect(estimateInputCostUsd(1_000_000, 3)).toBe(3);
    expect(estimateInputCostUsd(500_000, 3)).toBe(1.5);
  });
});

describe('formatUsd', () => {
  it('renders zero as $0', () => {
    expect(formatUsd(0)).toBe('$0');
  });

  it('uses 4 decimals below 1 cent', () => {
    expect(formatUsd(0.0007)).toBe('$0.0007');
  });

  it('uses 3 decimals between 1 cent and 1 dollar', () => {
    expect(formatUsd(0.12)).toBe('$0.120');
  });

  it('uses 2 decimals at and above one dollar', () => {
    expect(formatUsd(12.345)).toBe('$12.35');
    expect(formatUsd(1)).toBe('$1.00');
  });
});
