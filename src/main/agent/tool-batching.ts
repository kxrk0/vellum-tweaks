/**
 * Partition one turn's tool calls into ordered execution batches.
 *
 * Consecutive parallel-safe calls (independent reads/searches with no side
 * effects) form a batch that runs via Promise.all; everything else runs
 * sequentially in place. Batch order preserves the model's call order, so a
 * read AFTER a write still observes the write — the write simply forms its
 * own sequential batch between two parallel ones.
 *
 * Previously a single write in the turn forced the WHOLE turn sequential;
 * with this, "read 4 files then edit one" overlaps the four reads.
 */
export interface ToolBatch<T> {
  parallel: boolean;
  calls: T[];
}

export function partitionToolBatches<T>(
  calls: readonly T[],
  isParallelSafe: (call: T) => boolean
): ToolBatch<T>[] {
  const out: ToolBatch<T>[] = [];
  for (const call of calls) {
    const safe = isParallelSafe(call);
    const last = out[out.length - 1];
    if (last && last.parallel === safe) {
      last.calls.push(call);
    } else {
      out.push({ parallel: safe, calls: [call] });
    }
  }
  // A parallel batch of one gains nothing from Promise.all — normalise to
  // sequential so callers can branch on `parallel` meaning "genuinely fans out".
  for (const b of out) {
    if (b.parallel && b.calls.length < 2) b.parallel = false;
  }
  return out;
}
