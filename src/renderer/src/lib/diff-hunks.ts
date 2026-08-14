import type { DiffRow } from './line-diff';

/**
 * Hunk view over a unified line diff — the unit a reviewer accepts or rejects.
 *
 * A hunk is one run of consecutive changed rows (adds and dels, in whatever
 * order the LCS walk produced them). Context rows separate hunks and always
 * survive, so composing a partial result never needs to re-diff: walk the same
 * rows and, per hunk, either take the agent's side (adds) or keep the file's
 * side (dels).
 */
export interface DiffHunk {
  /** Index into the returned hunk list — stable for one diff render. */
  id: number;
  /** Inclusive index of the hunk's first row in the source row array. */
  startIdx: number;
  /** Exclusive index of the hunk's last row + 1. */
  endIdx: number;
  added: number;
  removed: number;
  /** 1-based line number in the ORIGINAL file, null for pure insertions. */
  oldStart: number | null;
  /** 1-based line number in the PROPOSED file, null for pure deletions. */
  newStart: number | null;
}

export function splitHunks(rows: readonly DiffRow[]): DiffHunk[] {
  const hunks: DiffHunk[] = [];
  let i = 0;
  while (i < rows.length) {
    if (rows[i]!.kind === 'context') {
      i++;
      continue;
    }
    const startIdx = i;
    let added = 0;
    let removed = 0;
    let oldStart: number | null = null;
    let newStart: number | null = null;
    while (i < rows.length && rows[i]!.kind !== 'context') {
      const row = rows[i]!;
      if (row.kind === 'add') added++;
      else removed++;
      if (oldStart === null && row.oldNo !== null) oldStart = row.oldNo;
      if (newStart === null && row.newNo !== null) newStart = row.newNo;
      i++;
    }
    hunks.push({ id: hunks.length, startIdx, endIdx: i, added, removed, oldStart, newStart });
  }
  return hunks;
}

/** Map every row index to the hunk that owns it (context rows map to -1). */
function rowOwners(rows: readonly DiffRow[], hunks: readonly DiffHunk[]): number[] {
  const owners = new Array<number>(rows.length).fill(-1);
  for (const h of hunks) {
    for (let i = h.startIdx; i < h.endIdx; i++) owners[i] = h.id;
  }
  return owners;
}

/**
 * Rebuild file content with the listed hunks REJECTED — their adds dropped,
 * their dels kept. With an empty rejection set this reproduces the agent's
 * proposal byte for byte; with every hunk rejected it reproduces the original.
 */
export function composeSelected(rows: readonly DiffRow[], rejected: ReadonlySet<number>): string {
  const hunks = splitHunks(rows);
  const owners = rowOwners(rows, hunks);
  const out: string[] = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!;
    if (row.kind === 'context') {
      out.push(row.text);
      continue;
    }
    const isRejected = rejected.has(owners[i]!);
    if (row.kind === 'add' ? !isRejected : isRejected) out.push(row.text);
  }
  return out.join('\n');
}

/** Human line range of a hunk, for labels and agent feedback. */
export function hunkRange(hunk: DiffHunk): string {
  const start = hunk.oldStart ?? hunk.newStart;
  if (start === null) return 'unknown range';
  const span = hunk.removed > 0 ? hunk.removed : hunk.added;
  const end = start + Math.max(0, span - 1);
  return start === end ? `line ${start}` : `lines ${start}-${end}`;
}

/**
 * Feedback the agent receives when a write lands only partially. Without it a
 * partial apply looks like a full success and the next turn happily re-emits
 * the rejected code.
 */
export function rejectionSummary(hunks: readonly DiffHunk[], rejected: ReadonlySet<number>): string {
  const dropped = hunks.filter((h) => rejected.has(h.id));
  if (dropped.length === 0) return '';
  const detail = dropped
    .map((h) => `${hunkRange(h)} (+${h.added}/-${h.removed})`)
    .join(', ');
  return (
    `The user applied ${hunks.length - dropped.length} of ${hunks.length} hunks. ` +
    `Rejected: ${detail}. Those changes are NOT on disk — treat them as declined and do not re-send them ` +
    `unless the user asks for them.`
  );
}
