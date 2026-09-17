import { describe, it, expect } from 'vitest';
import { isUniformBitmap, blankCaptureNote } from './blank-capture';

/**
 * `take_screenshot` captured at `did-finish-load`, which fires when the
 * document and its subresources have finished DOWNLOADING — the bundle has
 * arrived and has not run. Anything that mounts in JavaScript, which is every
 * dev server the design loop points at, has not painted at that instant, so
 * the frame is the empty shell.
 *
 * It came back as a success with the image attached and the sentence "inspect
 * it before claiming the page looks right". Design mode's protocol is to
 * screenshot after every UI change and judge the result against taste.md, so
 * the model was being handed a blank rectangle to judge — while the harness
 * could have known, because a flat bitmap is cheap to recognise.
 */

/** A BGRA frame filled with one colour. */
function flat(width: number, height: number, b = 255, g = 255, r = 255): Buffer {
  const buf = Buffer.alloc(width * height * 4);
  for (let i = 0; i < buf.length; i += 4) {
    buf[i] = b;
    buf[i + 1] = g;
    buf[i + 2] = r;
    buf[i + 3] = 255;
  }
  return buf;
}

/** Paint one pixel a different colour. */
function dot(buf: Buffer, width: number, x: number, y: number): Buffer {
  const i = (y * width + x) * 4;
  buf[i] = 0;
  buf[i + 1] = 0;
  buf[i + 2] = 0;
  return buf;
}

describe('isUniformBitmap', () => {
  it('calls an all-white frame blank — the shell before the app mounts', () => {
    expect(isUniformBitmap(flat(1280, 800), 1280, 800)).toBe(true);
  });

  it('calls an all-dark frame blank too, because a dark theme is still blank', () => {
    expect(isUniformBitmap(flat(1280, 800, 21, 21, 21), 1280, 800)).toBe(true);
  });

  it('a page with content is not blank', () => {
    // One line of text, the realistic minimum. At a 24-per-axis grid the rows
    // were 33px apart on an 800px frame — taller than this band — so a page
    // with a single heading fell between samples and was called blank.
    const buf = flat(1280, 800);
    for (let y = 400; y < 418; y++) for (let x = 200; x < 900; x++) dot(buf, 1280, x, y);
    expect(isUniformBitmap(buf, 1280, 800)).toBe(false);
  });

  it('a heading in the top-left alone is enough', () => {
    const buf = flat(1280, 800);
    for (let y = 40; y < 80; y++) for (let x = 40; x < 400; x++) dot(buf, 1280, x, y);
    expect(isUniformBitmap(buf, 1280, 800)).toBe(false);
  });

  it('says nothing about a bitmap that is not the size it claims', () => {
    // A truncated buffer cannot be judged, and guessing would put a warning on
    // a screenshot that may be perfectly fine.
    expect(isUniformBitmap(flat(10, 10), 1280, 800)).toBe(false);
    expect(isUniformBitmap(flat(4, 4), 0, 0)).toBe(false);
  });

  it('reads BGRA, so two colours that share a channel are still different', () => {
    // Packing only one channel would call pure red and pure blue identical.
    const buf = flat(64, 64, 255, 0, 0); // blue
    for (let x = 0; x < 64; x += 2) {
      const i = (32 * 64 + x) * 4;
      buf[i] = 0;
      buf[i + 1] = 0;
      buf[i + 2] = 255; // red
    }
    expect(isUniformBitmap(buf, 64, 64)).toBe(false);
  });

  it('is cheap — it samples a grid rather than reading 4 MB', () => {
    // A full scan of a 4K frame is ~33 MP; the grid is bounded regardless.
    const t0 = performance.now();
    isUniformBitmap(flat(3840, 2160), 3840, 2160);
    expect(performance.now() - t0).toBeLessThan(50);
  });
});

describe('blankCaptureNote', () => {
  it('names both causes and a way forward for each', () => {
    const note = blankCaptureNote('http://localhost:5173', 1750);
    expect(note).toContain('1750ms');
    // Genuinely blank, or not painted yet — the model acts differently on each.
    expect(note).toMatch(/genuinely blank/i);
    expect(note).toMatch(/JavaScript/);
    expect(note).toMatch(/run the tool again/i);
    expect(note).toMatch(/browser tool/i);
  });
});
