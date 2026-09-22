/**
 * The line-number gutter every numbered block in this app shares.
 *
 * It was `String(n).padStart(6)` plus a tab at four separate sites — seven
 * characters a line, whatever the file. Measured across every `read_file`
 * result in this machine's archive (85 results, 7,077 numbered lines,
 * 2026-09-22): 49,539 characters of gutter, ~12,385 tokens, 18.6% of the read
 * body — against 27,681 padded to the widest number each block actually
 * shows. No line in the archive needed more than four digits, so two of the
 * six columns had never once been used.
 *
 * The numbers themselves are earned: they are how the model cites `file:line`
 * and how `replace_in_file` is aimed. The padding is what is being spent
 * here, and aligning to the block's own widest number keeps every column
 * straight while dropping 44% of it. `read_file` is the largest single
 * consumer of tool-result characters in the archive at 61%.
 *
 * Nothing parses this back off — checked across `src` before the change —
 * so the width is a display choice and not a contract.
 */

/** Columns needed for the largest line number a block will show. */
export function gutterWidth(largestLine: number): number {
  return Math.max(1, String(Math.max(1, Math.trunc(largestLine))).length);
}

/**
 * `lines`, numbered from `start`, right-aligned to the widest number shown.
 *
 * The content after the tab is untouched — tabs, trailing spaces and empty
 * lines are content, and a read that tidies what it shows is a read the model
 * cannot edit against.
 */
export function numberLines(lines: readonly string[], start: number): string {
  if (lines.length === 0) return '';
  const width = gutterWidth(start + lines.length - 1);
  return lines.map((l, i) => `${String(start + i).padStart(width)}\t${l}`).join('\n');
}
