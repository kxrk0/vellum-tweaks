import { describe, it, expect } from 'vitest';
import {
  effectiveRailWidth,
  maxRailWidth,
  RAIL_MAX,
  RAIL_FLOOR,
  RAIL_SHARE,
  SIDEBAR_W,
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

  it('keeps the conversation the wider column on a restored window', () => {
    const available = 1350 - SIDEBAR_W;
    const max = maxRailWidth(1350, true);
    expect(max).toBe(Math.floor(available * RAIL_SHARE));
    // The rule that bit: available - CENTER_MIN alone would have handed the
    // rail more than the chat beside it.
    expect(max).toBeLessThan(available - max);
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
});
