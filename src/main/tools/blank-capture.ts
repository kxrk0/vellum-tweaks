/**
 * Did the capture actually show a page?
 *
 * `take_screenshot` captures at `did-finish-load`, which fires when the
 * document and its subresources have finished DOWNLOADING — the bundle has
 * arrived, and has not run yet. For anything that mounts in JavaScript, which
 * is every dev server the design loop points at, the frame at that instant is
 * the empty shell: one flat colour.
 *
 * The tool returned it as a success with an image attached and the sentence
 * "inspect it before claiming the page looks right". Design mode's protocol is
 * to screenshot after every UI change and judge the result against taste.md,
 * so the model was being asked to judge a blank rectangle — and the harness
 * could have known, because a uniform bitmap is cheap to recognise.
 *
 * Kept separate from browser-tools so it can be tested without Electron: the
 * bitmap is the only thing that matters and it is just bytes.
 */

/**
 * Pixels sampled per axis. A grid, not a scan — 4 MB of BGRA per capture does
 * not need reading in full to answer "is any of it different".
 *
 * 64 rather than 24: at 24 the rows are 33px apart on a 800px frame, which is
 * taller than a line of text, so a page with one heading on it could fall
 * between samples and be called blank. 4,096 samples against a million pixels
 * is still nothing, and a false "blank" note on a page that rendered is the
 * one way this check can make things worse.
 */
const SAMPLE_GRID = 64;

/**
 * True when every sampled pixel is the same colour.
 *
 * Deliberately exact rather than "nearly uniform": the question is whether
 * ANYTHING rendered, and a page with a solid background plus one spinner must
 * not be called blank. A false negative costs nothing; a false positive would
 * put a warning on a screenshot that is fine.
 *
 * `bitmap` is BGRA, four bytes per pixel, row-major — what
 * `NativeImage.toBitmap()` returns. (`getBitmap` is a deprecated alias whose
 * own typing says it returns void.)
 */
export function isUniformBitmap(
  bitmap: Uint8Array | Buffer,
  width: number,
  height: number
): boolean {
  if (width <= 0 || height <= 0) return false;
  const expected = width * height * 4;
  // A bitmap that is not the size it claims cannot be judged; say nothing
  // rather than something wrong.
  if (bitmap.length < expected) return false;

  const stepX = Math.max(1, Math.floor(width / SAMPLE_GRID));
  const stepY = Math.max(1, Math.floor(height / SAMPLE_GRID));

  let first: number | null = null;
  for (let y = 0; y < height; y += stepY) {
    for (let x = 0; x < width; x += stepX) {
      const i = (y * width + x) * 4;
      // Pack BGR into one number; alpha is 255 everywhere in a capture.
      const px = (bitmap[i]! << 16) | (bitmap[i + 1]! << 8) | bitmap[i + 2]!;
      if (first === null) first = px;
      else if (px !== first) return false;
    }
  }
  return true;
}

/**
 * What to tell the model when the frame is flat.
 *
 * Both causes are real and the model can act on each, so both are named. A
 * dead end without a recovery costs a whole turn.
 */
export function blankCaptureNote(url: string, waitedMs: number): string {
  return (
    `\nNOTE: this capture is a single flat colour after waiting ${waitedMs}ms — nothing rendered. ` +
    `Either ${url} is genuinely blank, or it mounts its UI in JavaScript and had not painted yet. ` +
    `If a dev server is still starting, run the tool again; if the page needs interaction to render, ` +
    `drive it with the browser tool instead.`
  );
}
/**
 * The same fact, for the tool that is already driving the page.
 *
 * `blankCaptureNote` ends "drive it with the browser tool instead", which is a
 * dead end when the browser tool is what took the capture. It has `wait_for`,
 * so the next move is the one `take_screenshot` cannot offer.
 *
 * No wait is quoted because none was spent: `take_screenshot` opens a fresh
 * window and re-captures while the frame is flat, and this is a live tab the
 * agent has been clicking — re-capturing blind would be inventing a settle
 * the caller did not ask for.
 */
export function blankBrowserNote(url: string): string {
  return (
    `\n\nNOTE: this capture is a single flat colour — nothing rendered. ` +
    `Either ${url} is genuinely blank, or it had not painted when the frame was taken. ` +
    `wait_for a selector that should be on the page, then screenshot again.`
  );
}
