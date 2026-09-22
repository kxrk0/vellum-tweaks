import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, cleanup, act } from '@testing-library/react';
import { RunOrb } from './RunOrb';
import type { ToolCallView } from '@/stores/chat';

/**
 * Does the orb actually PAINT?
 *
 * The first ship rendered nothing visible (user screenshot 2026-09-22) and had
 * two causes — a theme that resolved to the OS rather than to this app, and a
 * liveness window narrow enough that the mark was usually absent. Both are
 * fixed by their own tests. Neither of those tests would have noticed a third
 * possibility: that the package draws nothing at all under our props.
 *
 * jsdom has no canvas, so `getContext` throws `Not implemented` and the orb
 * bails silently — which is exactly the shape of a component that renders an
 * empty box in production and passes every test above it. A RECORDING context
 * closes that: the engine runs, and what it asks the canvas to do is counted.
 *
 * It is deliberately not a pixel assertion. What is checkable here is that the
 * draw path is reached and issues real work on the frames after mount; whether
 * the result is beautiful is the screenshot's job.
 */

interface Recorder {
  calls: string[];
  ctx: Record<string, unknown>;
}

/** A 2D context that records what it was asked to do. */
function recordingContext(): Recorder {
  const calls: string[] = [];
  const noop =
    (name: string) =>
    (...args: unknown[]): unknown => {
      calls.push(`${name}(${args.length})`);
      return name === 'createLinearGradient' || name === 'createRadialGradient'
        ? { addColorStop: () => {} }
        : undefined;
    };
  const ctx: Record<string, unknown> = {
    canvas: { width: 0, height: 0 },
    // Every method the engine might reach for. A missing one would throw and
    // the failure would read as "the orb does not paint", which is the answer
    // this file exists to give honestly.
    ...Object.fromEntries(
      [
        'save', 'restore', 'scale', 'translate', 'rotate', 'setTransform', 'resetTransform',
        'clearRect', 'fillRect', 'strokeRect', 'beginPath', 'closePath', 'moveTo', 'lineTo',
        'arc', 'arcTo', 'ellipse', 'rect', 'roundRect', 'bezierCurveTo', 'quadraticCurveTo',
        'fill', 'stroke', 'clip', 'createLinearGradient', 'createRadialGradient',
        'drawImage', 'putImageData', 'measureText', 'fillText', 'strokeText', 'setLineDash',
      ].map((m) => [m, noop(m)])
    ),
  };
  return { calls, ctx };
}

const call = (name: string, status: ToolCallView['status'] = 'running'): ToolCallView =>
  ({ id: name, name, status, input: {}, finalInput: {} }) as unknown as ToolCallView;

let recorder: Recorder;
let frames = 0;
let getContext: typeof HTMLCanvasElement.prototype.getContext;

beforeEach(() => {
  recorder = recordingContext();
  frames = 0;
  getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = vi.fn(
    () => recorder.ctx
  ) as unknown as typeof HTMLCanvasElement.prototype.getContext;
  // The engine re-requests a frame from inside its own callback, so a mock
  // that runs the callback unconditionally recurses until the stack goes. A
  // BOUNDED pump is the honest shape: run a few frames and stop. Two is the
  // floor that means anything — the first usually only sizes the canvas, and a
  // one-frame probe would report an orb that never draws.
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
    if (frames >= 3) return 0;
    frames += 1;
    cb(frames * 16);
    return frames;
  });
});

afterEach(() => {
  cleanup();
  HTMLCanvasElement.prototype.getContext = getContext;
  vi.restoreAllMocks();
});

describe('the orb paints', () => {
  it('mounts a canvas at the inline preset and draws on it', () => {
    act(() => {
      render(<RunOrb tools={[call('read_file')]} live />);
    });

    const canvas = document.querySelector('.vlm-run-orb canvas') as HTMLCanvasElement | null;
    expect(canvas, 'the orb rendered no canvas at all').not.toBeNull();
    expect(recorder.calls.length, 'the canvas was never drawn on').toBeGreaterThan(0);
  });

  it('draws for every state the run classes map onto', () => {
    // Nine states ship; six are reachable from this transcript's ten run
    // classes. A state whose draw threw would be a blank mark for one kind of
    // work and nothing else — the hardest version of this to notice by eye.
    for (const name of [
      'read_file',
      'execute_command',
      'write_to_file',
      'take_screenshot',
      'new_task',
      'update_plan',
    ]) {
      recorder = recordingContext();
      frames = 0;
      act(() => {
        render(<RunOrb tools={[call(name)]} live />);
      });
      expect(recorder.calls.length, `${name} drew nothing`).toBeGreaterThan(0);
      cleanup();
    }
  });

  it('draws nothing when there is nothing to say', () => {
    act(() => {
      render(<RunOrb tools={[call('read_file', 'done')]} live={false} />);
    });
    expect(document.querySelector('.vlm-run-orb')).toBeNull();
    expect(recorder.calls).toHaveLength(0);
  });
});
/** One `clearRect` per frame — the engine's draw issues exactly one. */
function framesDrawn(): number {
  return recorder.calls.filter((c) => c === 'clearRect(4)').length;
}

/**
 * An IntersectionObserver shaped like a browser's: `observe` delivers one
 * initial record, asynchronously, saying the target is on screen.
 *
 * That delivery is the ONLY thing that starts the animation in production. The
 * engine starts its loop from an internal `start()`, which it reaches from
 * this callback — or, and only when `IntersectionObserver` is undefined,
 * directly at the end of its effect. jsdom has no IntersectionObserver, so
 * every other test in this file takes the branch no browser ever takes.
 */
function installIntersectionObserver(): () => void {
  const g = globalThis as Record<string, unknown>;
  const had = 'IntersectionObserver' in g;
  const prev = g['IntersectionObserver'];
  class BrowserShapedObserver {
    private readonly deliver: (entries: unknown[]) => void;
    constructor(cb: (entries: unknown[]) => void) {
      this.deliver = cb;
    }
    observe(target: Element): void {
      queueMicrotask(() => this.deliver([{ isIntersecting: true, target }]));
    }
    unobserve(): void {}
    disconnect(): void {}
  }
  g['IntersectionObserver'] = BrowserShapedObserver;
  return () => {
    if (had) g['IntersectionObserver'] = prev;
    else delete g['IntersectionObserver'];
  };
}

/** The setting the user pointed at. Both this component and the package read
 *  the same query, so one stub answers for both. */
function forceReducedMotion(): () => void {
  const real = window.matchMedia;
  window.matchMedia = ((query: string) => ({
    matches: query.includes('prefers-reduced-motion'),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
  return () => {
    window.matchMedia = real;
  };
}

/**
 * Does it MOVE?
 *
 * The block above proves the draw path is REACHED, and cannot prove more. The
 * difference is the whole of a bug report: the engine draws one static frame
 * unconditionally before it decides whether to animate, and under reduced
 * motion it draws one frame and returns. So `calls.length > 0` — every
 * assertion above — is satisfied by a completely frozen orb, which is the
 * exact symptom reported on 2026-09-22 ("orbun animasyonu oynamiyor").
 *
 * Measured in real Chromium before this was written (headless shell 1228,
 * this component bundled and `clearRect` counted): 44 frames in 700 ms at
 * 20px, and a peak luminance change of ~180/255 per 120 ms once composited
 * over the chat surface at the span's own 0.85 opacity. The motion is
 * unmissable when it runs. What was missing was any way for a test to notice
 * that it had stopped — in the environment the app actually ships to, where
 * `IntersectionObserver` exists and the fallback branch is dead code.
 */
describe('the orb moves', () => {
  it('keeps drawing after the first frame, through the path a browser takes', async () => {
    const restore = installIntersectionObserver();
    try {
      await act(async () => {
        render(<RunOrb tools={[call('read_file')]} live />);
      });
      // The static frame plus the pumped ones. One alone means the loop never
      // started — a canvas frozen on the phase it mounted at.
      expect(frames, 'the animation loop never asked for a frame').toBeGreaterThan(0);
      // Exactly one draw per frame, plus the static one the engine issues
      // before it decides anything. Stated as an equality because the count is
      // the only witness independent of the rAF spy: a draw path that issued
      // fifty calls inside a single frame would satisfy any "more than one".
      expect(framesDrawn(), 'the orb did not draw once per frame').toBe(frames + 1);
    } finally {
      restore();
    }
  });

  it('paints but never animates under reduced motion', async () => {
    // Not a curiosity: it is what makes the assertion above mean something. A
    // gate that cannot see the frozen state cannot vouch for the moving one.
    // Measured on this machine the same day, through a hidden Electron window:
    // `prefers-reduced-motion` is false here, so the frozen orb a user saw was
    // NOT this state — which is only knowable because the two are separable.
    //
    // The DRAW COUNT is not the property and is deliberately not asserted: the
    // package's own reduced-motion hook starts false and corrects itself in an
    // effect, so the effect runs once down the animating path and once down the
    // static one, and paints twice. Whether a frame was ever REQUESTED is the
    // honest signature of frozen, and it survives that timing.
    const restoreMq = forceReducedMotion();
    const restoreIo = installIntersectionObserver();
    try {
      await act(async () => {
        render(<RunOrb tools={[call('read_file')]} live />);
      });
      expect(framesDrawn(), 'reduced motion should still paint the mark').toBeGreaterThan(0);
      expect(frames, 'reduced motion asked for an animation frame').toBe(0);
    } finally {
      restoreIo();
      restoreMq();
    }
  });
});
