import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

/**
 * A blank capture is a blank capture whichever tool took it.
 *
 * `blank-capture.ts` exists because `take_screenshot` handed the model a frame
 * that was one flat colour, attached, under "inspect it before claiming the
 * page looks right" — design mode's protocol is to screenshot after every UI
 * change and judge the result, so the model was being asked to judge an empty
 * rectangle while the harness could have known.
 *
 * Every word of that applies to `browser` with `action: "screenshot"`, which
 * is the one that captures the tab the agent has been DRIVING — and it had no
 * check at all. The module was written for this and wired into one of the two
 * capture paths.
 *
 * The next move differs, which is why the note does. `take_screenshot` can
 * only suggest driving the page with the browser tool; the browser tool IS
 * that, and it has `wait_for`.
 */

const userData = vi.hoisted(() => ({ dir: '' }));
const frame = vi.hoisted(() => ({ flat: true }));

const fakeImage = {
  getSize: (): { width: number; height: number } => ({ width: 800, height: 600 }),
  toBitmap: (): Buffer => {
    const buf = Buffer.alloc(800 * 600 * 4, 7);
    // One pixel of a different colour is the whole difference between a page
    // that rendered and one that did not.
    if (!frame.flat) buf[0] = 9;
    return buf;
  },
  toPNG: (): Buffer => Buffer.alloc(16),
  toJPEG: (): Buffer => Buffer.alloc(8),
  resize: (): typeof fakeImage => fakeImage,
};

vi.mock('electron', () => ({
  app: { getPath: () => userData.dir },
  BrowserWindow: class {},
  nativeImage: { createFromBuffer: () => fakeImage },
}));

const { browserTool } = await import('./browser-tools');

function ctxWith(result: Record<string, unknown>): Record<string, unknown> {
  return {
    workspace: { getRoot: () => null, resolvePath: (p: string) => p },
    // `screenshot` is a CONTENT action, so the view guard runs on the page
    // the guest actually landed on. A dev server this session started is
    // exactly what it lets through.
    terminal: { getDevServers: () => ['http://localhost:5173'] },
    signal: new AbortController().signal,
    mainWindow: null,
    railBrowser: {
      available: () => true,
      run: async () => result,
    },
  };
}

beforeEach(() => {
  userData.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vlm-blank-'));
  frame.flat = true;
});

afterAll(() => {
  // Each beforeEach makes its own; clearing the parent is not ours to do.
});

describe('browser screenshot on a page that never painted', () => {
  it('says the frame is flat, and what to do about it here', async () => {
    const res = await browserTool.execute(
      { action: 'screenshot' },
      ctxWith({ ok: true, base64: 'AAAA', url: 'http://localhost:5173/' }) as never
    );
    expect(res.content).toMatch(/flat colour/i);
    expect(res.content).toMatch(/wait_for/);
    // Still a success with the picture attached: a blank page is an answer,
    // and `take_screenshot` does not call it an error either.
    expect(res.isError).toBeFalsy();
    expect(res.images?.length).toBe(1);
  });

  it('says nothing when something rendered', async () => {
    frame.flat = false;
    const res = await browserTool.execute(
      { action: 'screenshot' },
      ctxWith({ ok: true, base64: 'AAAA', url: 'http://localhost:5173/' }) as never
    );
    expect(res.content).not.toMatch(/flat colour/i);
    expect(res.images?.length).toBe(1);
  });
});
