import { describe, it, expect } from 'vitest';

/**
 * The two things jsdom does not implement that this app mounts anyway.
 *
 * `test-setup.ts` fills both. Neither stub is ever asserted by the components
 * that need them — `matchMedia` is read by framer-motion's `useReducedMotion`
 * deep inside a render, and `getContext` by `thinking-orbs` from a mount
 * effect — so a stub that stopped being installed would not fail a test. It
 * would print error stacks on a green run, which is how the canvas gap lived:
 * seventeen `Not implemented: HTMLCanvasElement.prototype.getContext` traces
 * across two suites while all 877 renderer tests passed.
 *
 * A run that prints errors and passes teaches its reader to skip errors. This
 * is the gate that keeps it from happening again.
 */

describe('the jsdom gaps test-setup fills', () => {
  it('a canvas answers a 2D context instead of throwing', () => {
    // jsdom THROWS here rather than answering null, so the component cannot
    // guard against it — `thinking-orbs` catches nothing and bails silently.
    const ctx = document.createElement('canvas').getContext('2d');
    expect(ctx, 'getContext("2d") answered nothing').not.toBeNull();
  });

  it('that context carries the whole surface the orb engine draws through', () => {
    // A missing method would throw from inside the engine, and the failure
    // would read as "the orb does not paint" — the answer
    // `run-orb-paint.test.tsx` exists to give honestly, with a recording
    // context of its own.
    const ctx = document.createElement('canvas').getContext('2d') as unknown as Record<
      string,
      unknown
    >;
    for (const m of ['clearRect', 'beginPath', 'arc', 'fill', 'stroke', 'save', 'restore']) {
      expect(typeof ctx[m], `the stub has no ${m}`).toBe('function');
    }
    // The gradient builders must answer an object with `addColorStop`, or the
    // engine's first gradient throws.
    const grad = (ctx['createRadialGradient'] as () => { addColorStop: unknown })();
    expect(typeof grad.addColorStop).toBe('function');
  });

  it('an unknown context kind is null, not a stub pretending to be one', () => {
    // A `webgl` request answered with a 2D-shaped object is a lie that fails
    // later and further away.
    expect(document.createElement('canvas').getContext('webgl')).toBeNull();
  });

  it('matchMedia answers a no-match query', () => {
    expect(typeof window.matchMedia).toBe('function');
    expect(window.matchMedia('(prefers-reduced-motion: reduce)').matches).toBe(false);
  });
});
