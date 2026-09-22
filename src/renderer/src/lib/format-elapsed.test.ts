// @vitest-environment node
// This file asserts on pure functions and never touches the DOM, so it
// skips the jsdom environment. See `jsdom-gaps.test.ts` for what that
// environment provides when a file does need it.
import { describe, it, expect } from 'vitest';
import { formatElapsed } from './format-elapsed';

/**
 * The one elapsed format every header and row shares. The floor matters: a
 * turn that did three things in 400ms is not a turn that worked for nothing.
 */
describe('formatElapsed', () => {
  it('never reports a sub-second turn as zero', () => {
    expect(formatElapsed(0)).toBe('<1s');
    expect(formatElapsed(1)).toBe('<1s');
    expect(formatElapsed(999)).toBe('<1s');
    expect(formatElapsed(-5)).toBe('<1s');
  });

  it('counts whole seconds under a minute', () => {
    expect(formatElapsed(1000)).toBe('1s');
    expect(formatElapsed(59_999)).toBe('59s');
  });

  it('pads the seconds once there are minutes', () => {
    expect(formatElapsed(60_000)).toBe('1m 00s');
    expect(formatElapsed(72_000)).toBe('1m 12s');
  });
});
