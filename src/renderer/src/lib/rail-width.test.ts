// @vitest-environment node
// This file asserts on pure functions and never touches the DOM, so it
// skips the jsdom environment. See `jsdom-gaps.test.ts` for what that
// environment provides when a file does need it.
import { describe, it, expect } from 'vitest';
import {
  effectiveRailWidth,
  maxRailWidth,
  RAIL_MAX,
  RAIL_FLOOR,
  RAIL_SHARE,
  SIDEBAR_W,
  CENTER_MIN,
} from './rail-width';

/**
 * The rail kept one absolute width whatever the window did. 700px is
 * comfortable maximized at 1920 and ruinous restored at 1350: sidebar 240 +
 * rail 700 leaves the centre 410, and at that width the composer's controls
 * stack and the welcome headline breaks mid-phrase (user screenshots
 * 2026-09-13).
 */
describe('maxRailWidth', () => {
  it('allows the full ceiling on a maximized window', () => {
    expect(maxRailWidth(1920, true)).toBe(RAIL_MAX);
  });

  it('leaves the conversation its floor on a restored window', () => {
    const available = 1350 - SIDEBAR_W;
    const max = maxRailWidth(1350, true);
    // Whichever rule binds — the share or the centre column's floor — what is
    // left for the conversation is never less than CENTER_MIN. That is the
    // promise; which rule delivers it is an implementation detail, and it
    // changed when the ceiling was raised for the Browser tab (2026-09-14).
    expect(available - max).toBeGreaterThanOrEqual(CENTER_MIN);
    expect(max).toBeLessThanOrEqual(Math.floor(available * RAIL_SHARE));
  });

  it("gives back the sidebar's width when it is closed", () => {
    expect(maxRailWidth(1350, false)).toBeGreaterThan(maxRailWidth(1350, true));
  });

  it('never goes below the floor, however narrow the window', () => {
    expect(maxRailWidth(700, true)).toBe(RAIL_FLOOR);
    expect(maxRailWidth(320, true)).toBe(RAIL_FLOOR);
  });
});

describe('effectiveRailWidth', () => {
  it('honours the stored width when it fits', () => {
    expect(effectiveRailWidth(340, 1920, true)).toBe(340);
  });

  it('clamps a too-wide stored width instead of rewriting it', () => {
    const shown = effectiveRailWidth(700, 1350, true);
    expect(shown).toBeLessThan(700);
    expect(shown).toBe(maxRailWidth(1350, true));
    // And the same stored value returns in full once there is room again.
    expect(effectiveRailWidth(700, 1920, true)).toBe(700);
  });

  it('does not push the rail below the floor on a narrow window', () => {
    expect(effectiveRailWidth(700, 700, true)).toBe(RAIL_FLOOR);
  });

  it('every width below the ceiling is the user’s own, to the pixel', () => {
    // A "snap to the ceiling" rule lived here for one revision and made the
    // last few pixels of a drag do nothing (user report 2026-09-14). The
    // stored width is honoured exactly; only the ceiling ever overrides it.
    const max = maxRailWidth(1920, true);
    for (const w of [max - 1, max - 5, max - 11, max - 200]) {
      expect(effectiveRailWidth(w, 1920, true)).toBe(w);
    }
    expect(effectiveRailWidth(max + 50, 1920, true)).toBe(max);
  });
});
