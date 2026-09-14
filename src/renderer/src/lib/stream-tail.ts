/**
 * settleStreamTail — close what the model has not finished typing yet.
 *
 * Markdown compiles on every chunk, so a marker spends the time between its
 * two halves on screen as a literal character: `**Sebep` shows two asterisks,
 * then snaps to bold when the closer lands; `` `src/main `` shows a backtick
 * that becomes a chip a keystroke later. Every one of those is a visible jump
 * in a paragraph the reader is already reading.
 *
 * This appends the MISSING half — never removing or reordering anything — so
 * the span renders in its final form from the first character and simply
 * grows. The moment the model types the real closer the appended one stops
 * being generated, and the text is byte-identical to what it always was.
 *
 * Only while streaming, and only two constructs: `**strong**` and inline
 * code. A single `*` is a bullet as often as emphasis, `_` rides inside
 * identifiers, and `[` opens a link whose href would render as prose — those
 * are left exactly as typed rather than guessed at.
 */

const FENCE_RE = /^\s{0,3}(?:```|~~~)/;

/** The text after the last unclosed fence opener, or null when outside one. */
function isInsideFence(lines: readonly string[]): boolean {
  let inFence = false;
  for (const line of lines) if (FENCE_RE.test(line)) inFence = !inFence;
  return inFence;
}

/** Backticks that are not part of a longer run — a ``` span opener is a fence
 *  or a literal, not the inline code this closes. */
function countInlineTicks(line: string): number {
  let n = 0;
  for (const m of line.matchAll(/`+/g)) if (m[0].length === 1) n += 1;
  return n;
}

function countStrongMarkers(line: string): number {
  // Ignore the markers inside code spans: a `**` in a command is not emphasis.
  const withoutCode = line.replace(/`[^`]*`/g, '');
  return (withoutCode.match(/\*\*/g) ?? []).length;
}

export function settleStreamTail(text: string): string {
  if (!text) return text;
  const lines = text.split('\n');
  const last = lines[lines.length - 1] ?? '';
  // An unterminated fence is the model writing code: its body is verbatim and
  // nothing in it is emphasis.
  if (isInsideFence(lines)) return text;
  if (!last) return text;

  let closer = '';
  if (countInlineTicks(last) % 2 === 1) {
    // A chip that is still being typed. Closed first so the strong check below
    // sees the same shape the reader does.
    closer = '`';
  } else if (countStrongMarkers(last) % 2 === 1) {
    closer = '**';
  }
  if (!closer) return text;
  // A marker with nothing after it yet would render as an empty span that
  // flickers; wait for its first character.
  if (/(?:`|\*\*)\s*$/.test(last)) return text;
  return text + closer;
}
