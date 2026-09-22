import '@testing-library/jest-dom/vitest';

/**
 * jsdom has no canvas, and `getContext` THROWS rather than answering null.
 *
 * `thinking-orbs` calls it from a mount effect, so every suite that renders a
 * live `ExploreGroup` printed a `Not implemented: HTMLCanvasElement.prototype
 * .getContext` stack — seventeen of them across `activity-group.test.tsx` and
 * `run-render.bench.test.tsx` on a run where all 877 tests passed. A suite
 * that prints error stacks on a green run teaches its reader to skip them,
 * which is the one thing a test run must not do.
 *
 * It is a no-op, deliberately. Whether the orb actually PAINTS is asked in
 * `run-orb-paint.test.tsx`, which installs a RECORDING context of its own and
 * counts frames; this only stops jsdom from throwing at the components that
 * are about something else. The method list is the engine's whole surface, so
 * a missing one cannot turn into "the orb does not paint".
 *
 * Installed on the prototype rather than per-canvas because the element is
 * created inside the package, and restored by nobody: the paint test saves
 * what it finds and puts it back, which is this.
 */
const CANVAS_2D_METHODS = [
  'save', 'restore', 'scale', 'translate', 'rotate', 'setTransform', 'resetTransform',
  'clearRect', 'fillRect', 'strokeRect', 'beginPath', 'closePath', 'moveTo', 'lineTo',
  'arc', 'arcTo', 'ellipse', 'rect', 'roundRect', 'bezierCurveTo', 'quadraticCurveTo',
  'fill', 'stroke', 'clip', 'createLinearGradient', 'createRadialGradient',
  'drawImage', 'putImageData', 'measureText', 'fillText', 'strokeText', 'setLineDash',
] as const;

if (typeof HTMLCanvasElement !== 'undefined') {
  HTMLCanvasElement.prototype.getContext = function stubGetContext(
    this: HTMLCanvasElement,
    kind: string
  ): unknown {
    if (kind !== '2d') return null;
    const ctx: Record<string, unknown> = { canvas: this };
    for (const m of CANVAS_2D_METHODS) {
      ctx[m] =
        m === 'createLinearGradient' || m === 'createRadialGradient'
          ? () => ({ addColorStop: () => {} })
          : () => undefined;
    }
    return ctx;
  } as typeof HTMLCanvasElement.prototype.getContext;
}

// Stub window.api for component tests
beforeEach(() => {
  // @ts-expect-error — test-only mock
  globalThis.window = globalThis.window ?? {};
  // @ts-expect-error — test-only mock
  globalThis.window.api = globalThis.window.api ?? {};
  // jsdom doesn't implement matchMedia; framer-motion's useReducedMotion and
  // various media-query hooks need it. Provide a no-match stub.
  if (typeof window.matchMedia !== 'function') {
    // @ts-expect-error — test-only mock
    window.matchMedia = (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    });
  }
});
