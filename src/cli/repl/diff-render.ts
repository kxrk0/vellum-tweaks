/**
 * diff-render — produces a coloured line-based unified diff for the
 * Ink `DiffPrompt`. Uses a Myers-style LCS to compute insertions /
 * deletions / context so the output stays compact for large files.
 *
 * Returned as `{ color, text }` rows so the caller can hand them
 * straight to Ink `<Text color>` without re-parsing ANSI.
 */

import { isColorEnabled } from '../themes';

export type DiffRowColor = 'red' | 'green' | 'gray' | 'white';

export interface DiffRow {
  color: DiffRowColor;
  text: string;
}

const CONTEXT_LINES = 3;
const MAX_ROWS = 200;

/**
 * Compute the longest-common-subsequence boundary between `a` and `b`
 * as a per-row decision array (`'='` = same, `'-'` = removed from a,
 * `'+'` = added in b). Standard DP table — fine for files up to a few
 * thousand lines, plenty for typical agent edits.
 */
function lcsDiff(a: string[], b: string[]): Array<'=' | '-' | '+'> {
  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        dp[i]![j] = (dp[i + 1]?.[j + 1] ?? 0) + 1;
      } else {
        dp[i]![j] = Math.max(dp[i + 1]?.[j] ?? 0, dp[i]?.[j + 1] ?? 0);
      }
    }
  }
  const out: Array<'=' | '-' | '+'> = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      out.push('=');
      i++;
      j++;
    } else if ((dp[i + 1]?.[j] ?? 0) >= (dp[i]?.[j + 1] ?? 0)) {
      out.push('-');
      i++;
    } else {
      out.push('+');
      j++;
    }
  }
  while (i < m) {
    out.push('-');
    i++;
  }
  while (j < n) {
    out.push('+');
    j++;
  }
  return out;
}

/**
 * Convert raw LCS output into displayable rows with surrounding
 * context. Stretches of unchanged lines longer than `CONTEXT_LINES * 2`
 * collapse to a `…` divider so the caller never floods the terminal
 * with hundreds of identical context lines.
 */
export function renderUnifiedDiff(current: string, proposed: string): DiffRow[] {
  const aLines = current === '' ? [] : current.split('\n');
  const bLines = proposed === '' ? [] : proposed.split('\n');
  const ops = lcsDiff(aLines, bLines);

  const rows: DiffRow[] = [];
  let ai = 0;
  let bi = 0;
  let unchangedRun: string[] = [];

  function flushUnchanged(): void {
    if (unchangedRun.length === 0) return;
    if (unchangedRun.length <= CONTEXT_LINES * 2 + 1) {
      for (const line of unchangedRun) rows.push({ color: 'gray', text: '  ' + line });
    } else {
      // Keep first/last CONTEXT_LINES, collapse the middle.
      for (let k = 0; k < CONTEXT_LINES; k++) {
        rows.push({ color: 'gray', text: '  ' + unchangedRun[k] });
      }
      rows.push({ color: 'gray', text: '  ' + '…' });
      for (let k = unchangedRun.length - CONTEXT_LINES; k < unchangedRun.length; k++) {
        rows.push({ color: 'gray', text: '  ' + unchangedRun[k] });
      }
    }
    unchangedRun = [];
  }

  for (const op of ops) {
    if (op === '=') {
      unchangedRun.push(aLines[ai] ?? '');
      ai++;
      bi++;
    } else if (op === '-') {
      flushUnchanged();
      rows.push({ color: 'red', text: '- ' + (aLines[ai] ?? '') });
      ai++;
    } else {
      flushUnchanged();
      rows.push({ color: 'green', text: '+ ' + (bLines[bi] ?? '') });
      bi++;
    }
    if (rows.length >= MAX_ROWS) break;
  }
  flushUnchanged();

  if (rows.length >= MAX_ROWS) {
    rows.push({ color: 'gray', text: '  ' + `… (${MAX_ROWS}+ lines, truncated)` });
  }

  if (!isColorEnabled()) {
    return rows.map((r) => ({ ...r, color: 'white' }));
  }
  return rows;
}
