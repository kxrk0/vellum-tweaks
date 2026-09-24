/**
 * Decide whether the chat timeline should stay pinned to the bottom
 * ("sticky" — keep auto-scrolling as new content arrives) after a scroll
 * event fires on the scroll container.
 *
 * The subtle part: a `scrollTop` *decrease* usually means "the user scrolled
 * up", which should release the pin. But the virtualizer estimates every
 * not-yet-measured turn at a fixed height (`estimateSize`); when a turn that's
 * shorter than the estimate gets measured, the list shrinks and the browser
 * clamps `scrollTop` *down* to the new bottom — also a decrease, but the user
 * did nothing and we must stay pinned. (This is the "auto-scroll randomly
 * stops, I have to scroll down myself" bug.) The tell is the resulting
 * position: a clamp lands exactly at the bottom (distance ≈ 0); a real
 * scroll-up lands meaningfully above it.
 */

export interface ScrollState {
  /** Current `scrollTop`. */
  currentTop: number;
  /** `scrollTop` recorded at the previous scroll event. */
  lastTop: number;
  /** `scrollHeight - currentTop - clientHeight` — px of content below the viewport. */
  distance: number;
}

/** Px from the bottom we still treat as "at the bottom" — generous enough to
 *  absorb a height-correction clamp and sub-pixel rounding, tight enough that
 *  a real upward scroll (tens of px) escapes it. */
const AT_BOTTOM_PX = 8;

/** Px from the bottom at which drifting back down re-engages auto-scroll. */
const NEAR_BOTTOM_PX = 100;

export function computeStickyOnScroll(prevSticky: boolean, s: ScrollState): boolean {
  // Sitting at (or clamped to) the very bottom → pinned, regardless of how we
  // got here. This is what neutralises the virtualizer-shrink clamp.
  if (s.distance <= AT_BOTTOM_PX) return true;
  // Moved up and away from the bottom → genuine user scroll-up; release.
  if (s.currentTop < s.lastTop - 2) return false;
  // Drifted back near the bottom (scrolled down, or content grew under us) → re-engage.
  if (s.distance < NEAR_BOTTOM_PX) return true;
  // Scrolling around well inside the history → leave the pin as it was.
  return prevSticky;
}

/**
 * The disclosure control a click inside the timeline landed on, if any: the
 * nearest `[aria-expanded]` ancestor of the target that is still inside
 * `container`. Every fold in the transcript — a turn, a run, a thought —
 * states its state that way, so this is the one question to ask of all of
 * them.
 */
export function disclosureControlIn(target: EventTarget | null, container: Element): Element | null {
  if (!(target instanceof Element)) return null;
  const control = target.closest('[aria-expanded]');
  return control && container.contains(control) ? control : null;
}
