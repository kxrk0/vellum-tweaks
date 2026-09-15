import type { Turn } from '@/stores/chat';

/**
 * A first guess at a turn's rendered height, from what the turn contains.
 *
 * The virtualizer needs a number before the row exists. A flat per-kind
 * constant was that number, and it was wrong by multiples: measured on an
 * 80-turn fixture, assistant turns rendered at 101, 241, 662 and 1369px
 * against a 200px guess. Every one of those gaps is a correction applied to
 * the list while the reader is mid-scroll — 8,763px of them in a single
 * upward wheel gesture, which is the stutter this exists to remove.
 *
 * It does not need to be exact. It needs to be the right ORDER, so the
 * correction that follows the real measurement is tens of pixels instead of
 * a thousand. Once a turn has been measured the real height is used instead
 * (ChatTimeline's measuredHeights) and this is never consulted again for it.
 */

/** Row chrome: the wrapper's bottom padding plus the bubble's own frame. */
const ROW_CHROME = 40;
/** A user bubble carries more: its own padding and the hover action row. */
const USER_CHROME = 56;
/** A body line at the chat column's 720px measure, ~92 characters. */
const CHARS_PER_LINE = 92;
const LINE_HEIGHT = 23;
/** Space between paragraphs. */
const PARAGRAPH_GAP = 12;
/** A collapsed reasoning row: one line, no body. */
const THINKING_ROW = 26;
/** One tool call's line inside a run, plus the run's own padding. */
const TOOL_ROW = 26;
const TOOL_GROUP_CHROME = 8;
/** A code block's own frame (header, border, padding) and its tighter lines. */
const CODE_CHROME = 32;
const CODE_LINE_HEIGHT = 19;

function wrappedLines(text: string): number {
  return Math.max(1, Math.ceil(text.length / CHARS_PER_LINE));
}

/** Markdown height: fenced blocks measure as code, everything else as prose. */
export function estimateMarkdownHeight(markdown: string): number {
  if (!markdown) return 0;
  let height = 0;
  let inFence = false;
  let fenceLines = 0;
  for (const line of markdown.split('\n')) {
    if (line.startsWith('```')) {
      if (inFence) {
        height += CODE_CHROME + fenceLines * CODE_LINE_HEIGHT;
        fenceLines = 0;
        inFence = false;
      } else {
        inFence = true;
      }
      continue;
    }
    if (inFence) {
      fenceLines++;
      continue;
    }
    if (line.trim() === '') continue;
    height += wrappedLines(line) * LINE_HEIGHT + PARAGRAPH_GAP;
  }
  // An unclosed fence is a code block still streaming in.
  if (inFence) height += CODE_CHROME + fenceLines * CODE_LINE_HEIGHT;
  return height;
}

export function estimateTurnHeight(turn: Turn): number {
  if (turn.kind === 'user') {
    return USER_CHROME + wrappedLines(turn.turn.text) * LINE_HEIGHT + (turn.turn.images?.length ? 180 : 0);
  }
  const t = turn.turn;
  let height = ROW_CHROME;
  if (t.body.length === 0) {
    // History without a body (older rows) still has the flat mirrors.
    if (t.thinking) height += THINKING_ROW;
    if (t.toolCallIds.length) height += TOOL_GROUP_CHROME + t.toolCallIds.length * TOOL_ROW;
    return height + estimateMarkdownHeight(t.text);
  }
  for (const block of t.body) {
    if (block.kind === 'thinking') height += THINKING_ROW;
    else if (block.kind === 'tools') height += TOOL_GROUP_CHROME + block.ids.length * TOOL_ROW;
    else height += estimateMarkdownHeight(block.text);
  }
  if (t.error) height += 40;
  return height;
}
