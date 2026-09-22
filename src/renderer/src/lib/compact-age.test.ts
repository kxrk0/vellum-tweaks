// @vitest-environment node
// This file asserts on pure functions and never touches the DOM, so it
// skips the jsdom environment. See `jsdom-gaps.test.ts` for what that
// environment provides when a file does need it.
import { describe, it, expect } from 'vitest';
import { compactAge } from './compact-age';

const NOW = Date.UTC(2026, 8, 14, 12, 0, 0);
const ago = (ms: number) => compactAge(NOW - ms, NOW);

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

describe('compactAge', () => {
  it('says now for anything under a minute', () => {
    expect(ago(0)).toBe('now');
    expect(ago(59_000)).toBe('now');
  });

  it('counts minutes up to the hour', () => {
    expect(ago(MIN)).toBe('1m');
    expect(ago(59 * MIN)).toBe('59m');
  });

  it('counts hours up to the day', () => {
    expect(ago(HOUR)).toBe('1h');
    expect(ago(4 * HOUR)).toBe('4h');
    expect(ago(23 * HOUR)).toBe('23h');
  });

  it('counts days up to the month', () => {
    expect(ago(DAY)).toBe('1d');
    expect(ago(9 * DAY)).toBe('9d');
    expect(ago(30 * DAY)).toBe('30d');
  });

  it('counts months up to the year', () => {
    expect(ago(31 * DAY)).toBe('1mo');
    expect(ago(62 * DAY)).toBe('2mo');
  });

  it('counts years after that', () => {
    expect(ago(400 * DAY)).toBe('1y');
    expect(ago(800 * DAY)).toBe('2y');
  });

  it('never says a negative age', () => {
    // A clock that re-synced backwards, or a row stamped a moment ahead.
    expect(compactAge(NOW + 10 * MIN, NOW)).toBe('now');
  });

  it('never says a zero', () => {
    for (let i = 1; i < 400; i++) {
      expect(ago(i * HOUR)).not.toMatch(/^0/);
    }
  });
});
