/**
 * Fold a long answer into head + hidden middle + tail WITHOUT breaking the
 * markdown.
 *
 * Slicing by raw line count cuts straight through fenced code: the head keeps
 * an unterminated ``` and the tail starts inside a block whose opener was
 * dropped. Markdown then reads the tail's indented lines as separate inline
 * code spans — the wall of grey pills, with the stray closing fence rendered
 * as literal text at the end.
 *
 * The fix is to close what the head opened and re-open what the tail is
 * standing inside, carrying the language so highlighting survives the fold.
 */

export interface FoldedMarkdown {
  head: string;
  tail: string;
  /** Lines the fold hides — what the "N lines hidden" row reports. */
  hiddenCount: number;
}

const FENCE_RE = /^\s*(`{3,}|~{3,})(.*)$/;

/**
 * Walk lines and report the fence state after each one: the info string of the
 * open fence (`''` when open with no language), or null when outside a block.
 */
function fenceStates(lines: readonly string[]): Array<string | null> {
  const states: Array<string | null> = [];
  let open: { marker: string; info: string } | null = null;
  for (const line of lines) {
    const m = FENCE_RE.exec(line);
    if (m) {
      const marker = m[1]!;
      const info = m[2]!.trim();
      if (!open) {
        open = { marker, info };
      } else if (marker[0] === open.marker[0] && marker.length >= open.marker.length && info === '') {
        // A closing fence carries no info string and is at least as long.
        open = null;
      }
    }
    states.push(open ? open.info : null);
  }
  return states;
}

export function foldMarkdown(text: string, headLines: number, tailLines: number): FoldedMarkdown | null {
  const lines = text.split('\n');
  if (lines.length <= headLines + tailLines) return null;

  const states = fenceStates(lines);
  const headEnd = headLines; // exclusive
  const tailStart = lines.length - tailLines;

  const headOpenInfo = states[headEnd - 1] ?? null;
  const head = headOpenInfo === null
    ? lines.slice(0, headEnd).join('\n')
    // Close the block the head left open, so it renders as code rather than
    // swallowing the fold row.
    : `${lines.slice(0, headEnd).join('\n')}\n\`\`\``;

  // The tail begins inside a block when the line BEFORE it left one open.
  const tailOpenInfo = states[tailStart - 1] ?? null;
  const tail = tailOpenInfo === null
    ? lines.slice(tailStart).join('\n')
    : `\`\`\`${tailOpenInfo}\n${lines.slice(tailStart).join('\n')}`;

  return { head, tail, hiddenCount: lines.length - headLines - tailLines };
}
