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
