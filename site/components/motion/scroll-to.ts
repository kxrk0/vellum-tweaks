/**
 * Scroll the page to a position, through whoever owns the scroll.
 *
 * With Lenis running, a bare `window.scrollTo` jumps the native position while
 * Lenis keeps animating its own, and the two fight for a frame. SmoothScroll
 * registers itself here; without it (reduced motion, before hydration) this
 * is the native call.
 */
export interface ScrollOptions {
  /** Seconds. */
  duration?: number;
  easing?: (t: number) => number;
}

interface Owner {
  to(y: number, opts: ScrollOptions): Promise<void>;
  /** Halt a programmatic scroll where it is. */
  stop(): void;
}

let owner: Owner | null = null;

export function setScrollOwner(next: Owner | null): void {
  owner = next;
}

/** Resolves when the page arrives — or at once, natively, where there is no
 *  smooth scroller to wait on. */
export function scrollToY(y: number, opts: ScrollOptions = {}): Promise<void> {
  if (owner) return owner.to(y, opts);
  window.scrollTo({ top: y, behavior: 'smooth' });
  return Promise.resolve();
}

export function stopScroll(): void {
  owner?.stop();
}

/** The tour registers how to play itself; the hero's cue asks for it. */
let tourPlayer: (() => void) | null = null;

export function setTourPlayer(fn: (() => void) | null): void {
  tourPlayer = fn;
}

/** False when there is no tour to play (narrow screen, reduced motion), so
 *  the caller can fall back to the plain anchor. */
export function playTour(): boolean {
  if (!tourPlayer) return false;
  tourPlayer();
  return true;
}
