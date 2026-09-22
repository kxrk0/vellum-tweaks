// @vitest-environment node
// This file asserts on pure functions and never touches the DOM, so it
// skips the jsdom environment. See `jsdom-gaps.test.ts` for what that
// environment provides when a file does need it.
import { describe, it, expect } from 'vitest';
import { sparkline } from './sparkline';

describe('sparkline', () => {
  it('returns empty string for empty input', () => {
    expect(sparkline([])).toBe('');
  });

  it('returns all-low blocks when every value is zero', () => {
    expect(sparkline([0, 0, 0, 0])).toBe('▁▁▁▁');
  });

  it('renders a peak in the middle as a full block', () => {
    const out = sparkline([1, 5, 10, 5, 1]);
    expect(out.length).toBe(5);
    expect(out[2]).toBe('█');
  });

  it('maps min to ▁ and max to █ when range is non-trivial', () => {
    const out = sparkline([0, 100]);
    expect(out[0]).toBe('▁');
    expect(out[1]).toBe('█');
  });

  it('handles a single positive value as a full block', () => {
    expect(sparkline([42])).toBe('█');
  });

  it('preserves length for every input', () => {
    expect(sparkline([1, 2, 3, 4, 5, 6, 7, 8])).toHaveLength(8);
  });

  it('treats negatives as zero (clamps without throwing)', () => {
    const out = sparkline([-1, 0, 5]);
    expect(out.length).toBe(3);
    expect(out[0]).toBe('▁');
    expect(out[2]).toBe('█');
  });
});
