/**
 * Line-level diff between two text blobs — the non-Monaco replacement for the
 * old Monaco `DiffEditor`. Produces an ordered list of rows (context / add /
 * del) suitable for a unified-diff render in the chat-first review surfaces
 * (diff approval overlay, composer plan review).
 *
 * Strategy: trim the common prefix + suffix (cheap, handles the usual
 * "small edit in a big file" case), then run an LCS DP over the differing
 * middle. A hard cell cap guards against pathological O(n·m) blowups on huge
 * files by falling back to a blunt replace of the middle region.
 */

export interface DiffRow {
  kind: 'add' | 'del' | 'context';
  text: string;
  oldNo: number | null;
  newNo: number | null;
}

const MAX_LCS_CELLS = 4_000_000;

export function computeLineDiff(original: string, modified: string): DiffRow[] {
  const a = original.length === 0 ? [] : original.split('\n');
  const b = modified.length === 0 ? [] : modified.split('\n');

  const rows: DiffRow[] = [];
  let aStart = 0;
  let bStart = 0;
  let aEnd = a.length;
  let bEnd = b.length;

  // Common prefix → context rows.
  while (aStart < aEnd && bStart < bEnd && a[aStart] === b[bStart]) {
    rows.push({ kind: 'context', text: a[aStart]!, oldNo: aStart + 1, newNo: bStart + 1 });
    aStart++;
    bStart++;
  }

  // Common suffix → collected, appended after the diffed middle.
  const suffix: DiffRow[] = [];
  while (aEnd > aStart && bEnd > bStart && a[aEnd - 1] === b[bEnd - 1]) {
    aEnd--;
    bEnd--;
    suffix.push({ kind: 'context', text: a[aEnd]!, oldNo: aEnd + 1, newNo: bEnd + 1 });
  }
  suffix.reverse();

  const midA = a.slice(aStart, aEnd);
  const midB = b.slice(bStart, bEnd);
  const n = midA.length;
  const m = midB.length;

  if (n * m > MAX_LCS_CELLS) {
    for (let i = 0; i < n; i++) rows.push({ kind: 'del', text: midA[i]!, oldNo: aStart + i + 1, newNo: null });
    for (let j = 0; j < m; j++) rows.push({ kind: 'add', text: midB[j]!, oldNo: null, newNo: bStart + j + 1 });
    return rows.concat(suffix);
  }

  // dp[i][j] = LCS length of midA[i:] vs midB[j:].
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i]![j] = midA[i] === midB[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
    }
  }

  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (midA[i] === midB[j]) {
      rows.push({ kind: 'context', text: midA[i]!, oldNo: aStart + i + 1, newNo: bStart + j + 1 });
      i++;
      j++;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
      rows.push({ kind: 'del', text: midA[i]!, oldNo: aStart + i + 1, newNo: null });
      i++;
    } else {
      rows.push({ kind: 'add', text: midB[j]!, oldNo: null, newNo: bStart + j + 1 });
      j++;
    }
  }
  while (i < n) {
    rows.push({ kind: 'del', text: midA[i]!, oldNo: aStart + i + 1, newNo: null });
    i++;
  }
  while (j < m) {
    rows.push({ kind: 'add', text: midB[j]!, oldNo: null, newNo: bStart + j + 1 });
    j++;
  }

  return rows.concat(suffix);
}

export interface DiffCounts {
  added: number;
  removed: number;
}

export function countDiffRows(rows: readonly DiffRow[]): DiffCounts {
  let added = 0;
  let removed = 0;
  for (const r of rows) {
    if (r.kind === 'add') added++;
    else if (r.kind === 'del') removed++;
  }
  return { added, removed };
}
