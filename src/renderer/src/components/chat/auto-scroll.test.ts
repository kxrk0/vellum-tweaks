// @vitest-environment node
// This file asserts on pure functions and never touches the DOM, so it
// skips the jsdom environment. See `jsdom-gaps.test.ts` for what that
// environment provides when a file does need it.
import { describe, it, expect } from 'vitest';
import { computeStickyOnScroll } from './auto-scroll';

describe('computeStickyOnScroll', () => {
  it('stays sticky when a virtualizer height-correction clamps scrollTop down to the bottom', () => {
    // The virtualizer over-estimated a short turn; measuring it shrank the list
    // and the browser pulled scrollTop up 46px — but we're still at the new
    // bottom (distance 0). Must NOT be treated as a user scroll-up.
    expect(
      computeStickyOnScroll(true, { currentTop: 1000, lastTop: 1046, distance: 0 })
    ).toBe(true);
  });

  it('releases the pin on a genuine upward scroll away from the bottom', () => {
    expect(
      computeStickyOnScroll(true, { currentTop: 500, lastTop: 900, distance: 600 })
    ).toBe(false);
  });

  it('re-engages auto-scroll when the user drifts back near the bottom', () => {
    expect(
      computeStickyOnScroll(false, { currentTop: 950, lastTop: 900, distance: 40 })
    ).toBe(true);
  });

  it('keeps the at-bottom position sticky even when scrollTop ticked down a few px', () => {
    expect(
      computeStickyOnScroll(false, { currentTop: 994, lastTop: 1000, distance: 4 })
    ).toBe(true);
  });

  it('leaves the pin untouched while scrolling around inside the history', () => {
    // Not near the bottom, not scrolling up → previous state is preserved.
    expect(
      computeStickyOnScroll(false, { currentTop: 700, lastTop: 600, distance: 800 })
    ).toBe(false);
    expect(
      computeStickyOnScroll(true, { currentTop: 700, lastTop: 600, distance: 800 })
    ).toBe(true);
  });
});
