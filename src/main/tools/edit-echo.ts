import { numberLines } from './line-gutter';

/**
 * What a file reads like now, around the lines an edit changed — returned
 * with `replace_in_file`'s success so the model can see its edit landed.
 *
 * The result used to be "Applied 1 block(s) to <path>." and nothing else, and
 * the model went back to look: across 73 eval runs (2026-09-25), 34 re-reads
 * of a file came straight after the model's own replace_in_file, each one a
 * model turn spent re-reading what it had just written. The changed lines,
 * numbered, with a little context, answer that look before it is asked.
 *
 * Worked out from the text before and after, not from the blocks, so it is
 * right whatever landed the edit — an exact match, a relaxed one, a re-anchored
 * block, or the user's own change in the approval overlay.
 */

/** Unchanged lines shown either side of a change. */
export const ECHO_CONTEXT_LINES = 2;
/** The whole echo's ceiling: past it the rest is named by range, not shown. */
export const ECHO_MAX_LINES = 60;
/** Lines on either side past which the exact diff is not computed. The
 *  common head and tail are trimmed first, so this is the changed stretch. */
const DIFF_WINDOW_LIMIT = 2_000;

interface Hunk {
  /** 1-based first and last line of the change in the NEW text; a pure
   *  deletion has `to < from` and marks where lines went. */
  from: number;
  to: number;
}

/** Changed stretches of `after`, by line, via LCS over the window the common
 *  head and tail leave. Null when the window is too large to diff exactly. */
function changedHunks(before: readonly string[], after: readonly string[]): Hunk[] | null {
  let head = 0;
  while (head < before.length && head < after.length && before[head] === after[head]) head++;
  let tail = 0;
  while (
    tail < before.length - head &&
    tail < after.length - head &&
    before[before.length - 1 - tail] === after[after.length - 1 - tail]
  ) tail++;
  const a = before.slice(head, before.length - tail);
  const b = after.slice(head, after.length - tail);
  if (a.length === 0 && b.length === 0) return [];
  if (a.length > DIFF_WINDOW_LIMIT || b.length > DIFF_WINDOW_LIMIT) return null;

  // lcs[i][j] = LCS length of a[i..] and b[j..], one row at a time from the end.
  const rows: Uint32Array[] = [];
  for (let i = 0; i <= a.length; i++) rows.push(new Uint32Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      rows[i]![j] = a[i] === b[j] ? rows[i + 1]![j + 1]! + 1 : Math.max(rows[i + 1]![j]!, rows[i]![j + 1]!);
    }
  }
  const hunks: Hunk[] = [];
  let open: Hunk | null = null;
  const touch = (newLine: number, inserted: boolean): void => {
    if (open && newLine <= open.to + 1) {
      if (inserted) open.to = Math.max(open.to, newLine);
      return;
    }
    open = { from: newLine, to: inserted ? newLine : newLine - 1 };
    hunks.push(open);
  };
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      i++;
      j++;
      open = null;
    } else if (j < b.length && (i >= a.length || rows[i]![j + 1]! >= rows[i + 1]![j]!)) {
      touch(head + j + 1, true);
      j++;
    } else {
      touch(head + j + 1, false);
      i++;
    }
  }
  return hunks;
}

/**
 * The echo, or '' when nothing changed. `after` is what was written, EOL
 * normalised the same way as `before`.
 */
export function echoEditedRegions(before: string, after: string): string {
  const oldLines = before.split('\n');
  const newLines = after.split('\n');
  const hunks = changedHunks(oldLines, newLines);
  if (hunks === null) {
    return `\n\nThe change spans more than ${DIFF_WINDOW_LIMIT} lines; read the file to see it.`;
  }
  if (hunks.length === 0) return '';

  // Context around each hunk, merged where the windows touch.
  const windows: Array<{ from: number; to: number }> = [];
  for (const h of hunks) {
    const from = Math.max(1, Math.min(h.from, h.to + 1) - ECHO_CONTEXT_LINES);
    const to = Math.min(newLines.length, Math.max(h.to, h.from - 1) + ECHO_CONTEXT_LINES);
    const last = windows[windows.length - 1];
    if (last && from <= last.to + 1) last.to = Math.max(last.to, to);
    else windows.push({ from, to });
  }

  const shown: string[] = [];
  let budget = ECHO_MAX_LINES;
  const unshown: string[] = [];
  for (const w of windows) {
    const size = w.to - w.from + 1;
    if (budget <= 0) {
      unshown.push(`${w.from}–${w.to}`);
      continue;
    }
    const take = Math.min(size, budget);
    shown.push(numberLines(newLines.slice(w.from - 1, w.from - 1 + take), w.from));
    if (take < size) unshown.push(`${w.from + take}–${w.to}`);
    budget -= take;
  }
  const more = unshown.length > 0 ? `\n(more changed lines not shown: ${unshown.join(', ')} — read_file those lines if you need them)` : '';
  return `\n\nThe file now reads, around your edit:\n${shown.join('\n…\n')}${more}`;
}
