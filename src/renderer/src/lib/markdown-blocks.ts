/**
 * loosenMarkdownBlocks — put the blank line back where the model dropped it.
 *
 * CommonMark needs a blank line between running prose and the block that
 * follows it. Models write without one constantly:
 *
 *     Here is the plan:
 *     - first
 *     - second
 *     That is all.
 *
 * remark then reads a heading as part of the paragraph above it, a list glued
 * to its introducing sentence renders tight against it, and the sentence
 * AFTER a list is swallowed as a lazy continuation of the last item. The
 * answer arrives as one lump with markers in it — "çok iç içe" (user
 * screenshot 2026-09-14).
 *
 * This is a line-wise pass, not a parser: it only INSERTS blank lines where a
 * block visibly starts or ends, and collapses a run of three or more into one
 * seam. Nothing is rewritten and nothing is removed, so the worst case of a
 * wrong guess is a paragraph break the prose would have read as one anyway.
 * Fenced code is copied through verbatim — a blank line inside a fence is
 * content, and an unterminated fence (still streaming) keeps that protection
 * to the end of the text.
 */

const FENCE_RE = /^\s{0,3}(?:```|~~~)/;
const HEADING_RE = /^ {0,3}#{1,6}\s/;
const BULLET_RE = /^ {0,3}[-*+]\s+\S/;
const ORDERED_RE = /^ {0,3}\d{1,9}[.)]\s+\S/;
const QUOTE_RE = /^ {0,3}>/;
const TABLE_RE = /^ {0,3}\|/;
/** `---`, `***`, `___` — three or more of one mark, nothing else on the line. */
const HR_RE = /^ {0,3}(?:-\s*(?:-\s*){2,}|\*\s*(?:\*\s*){2,}|_\s*(?:_\s*){2,})$/;
/** The block above continuing: a list item's body, an indented code line. */
const INDENTED_RE = /^ {2,}\S/;

type LineKind = 'blank' | 'heading' | 'list' | 'quote' | 'table' | 'hr' | 'indented' | 'text';

function kindOf(line: string): LineKind {
  if (!line.trim()) return 'blank';
  if (HEADING_RE.test(line)) return 'heading';
  if (HR_RE.test(line)) return 'hr';
  if (BULLET_RE.test(line) || ORDERED_RE.test(line)) return 'list';
  if (QUOTE_RE.test(line)) return 'quote';
  if (TABLE_RE.test(line)) return 'table';
  if (INDENTED_RE.test(line)) return 'indented';
  return 'text';
}

/** Blocks that must not begin on the line after a paragraph. */
const OPENS_BLOCK: ReadonlySet<LineKind> = new Set<LineKind>(['heading', 'list', 'quote', 'table', 'hr']);

/** Blocks whose last line must not be followed straight by a paragraph. */
const CLOSES_BLOCK: ReadonlySet<LineKind> = new Set<LineKind>(['heading', 'list', 'quote', 'table']);

function needsSeam(prev: LineKind, cur: LineKind): boolean {
  if (prev === 'blank' || cur === 'blank') return false;
  // Prose running straight into a block.
  if (prev === 'text' && OPENS_BLOCK.has(cur)) return true;
  // A block running straight back into prose. `indented` is the block's own
  // body — a list item's second line, not a new paragraph.
  if (CLOSES_BLOCK.has(prev) && cur === 'text') return true;
  // Two different blocks touching: a quote under a list, a table under a
  // heading. Same-kind neighbours are one block and stay tight.
  if (OPENS_BLOCK.has(prev) && OPENS_BLOCK.has(cur) && prev !== cur) return true;
  return false;
}

export function loosenMarkdownBlocks(text: string): string {
  if (!text || !text.includes('\n')) return text;
  const lines = text.split('\n');
  const out: string[] = [];
  let inFence = false;
  let blankRun = 0;
  let prevKind: LineKind = 'blank';
  for (const line of lines) {
    if (FENCE_RE.test(line)) {
      inFence = !inFence;
      out.push(line);
      // A fence is its own block on both sides; nothing needs a seam against
      // it, and the line after a closing fence starts fresh.
      prevKind = 'blank';
      blankRun = 0;
      continue;
    }
    if (inFence) {
      out.push(line);
      continue;
    }
    const kind = kindOf(line);
    if (kind === 'blank') {
      blankRun += 1;
      // One seam is a seam; a run of them is the model padding.
      if (blankRun <= 1) out.push(line);
      prevKind = 'blank';
      continue;
    }
    blankRun = 0;
    if (out.length > 0 && needsSeam(prevKind, kind)) out.push('');
    out.push(line);
    prevKind = kind;
  }
  return out.join('\n');
}
