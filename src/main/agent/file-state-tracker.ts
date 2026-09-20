/**
 * FileStateTracker — per-session record of files read/written by the agent.
 *
 * Tracks:
 *   - content snapshots with a lightweight checksum (charcode sum) for
 *     cheap change detection on subsequent reads.
 *   - timestamps of last access, used by the Compactor for decay weighting.
 *
 * Clears on agent reset (new chat session). Not persisted to disk.
 */

/** A run of lines, 1-based and inclusive at both ends. */
export interface Span {
  from: number;
  to: number;
}

/** What the model has been shown of a file it has seen only part of. */
export interface SeenExtent {
  /** Merged, sorted, non-overlapping spans of lines it was shown. */
  spans: readonly Span[];
  /** Lines the file had when it was read. */
  total: number;
  /** How many of them it has seen. */
  seenLines: number;
  /** The first line it has NOT seen — where reading on starts. */
  gapStart: number;
}

/** Whether `from`..`to` is entirely inside what was seen. */
export function extentCovers(extent: SeenExtent, from: number, to: number): boolean {
  return extent.spans.some((s) => s.from <= from && s.to >= to);
}

/** The extent in a sentence: one span reads as a range, several as a count. */
export function describeExtent(extent: SeenExtent): string {
  if (extent.seenLines >= extent.total) return `all ${extent.total} line(s)`;
  const only = extent.spans.length === 1 ? extent.spans[0] : null;
  return only
    ? `lines ${only.from}-${only.to} of ${extent.total}`
    : `${extent.seenLines} of ${extent.total} line(s), in ${extent.spans.length} pieces`;
}

/** An extent for a file the model has seen whole. */
export function fullExtent(total: number): SeenExtent {
  return {
    spans: [{ from: 1, to: total }],
    total,
    seenLines: total,
    gapStart: total + 1,
  };
}

export class FileStateTracker {
  private snapshots = new Map<
    string,
    { content: string; readAt: number; checksum: number }
  >();
  private stale = new Set<string>();
  /**
   * Files the model has seen only PART of.
   *
   * `recordRead` stores the whole file whatever the model was shown, because
   * the snapshot's job is change detection. `hasBeenRead` then answered yes
   * for a file the model had seen 200 lines of out of 2,000 — and a whole-file
   * `write_to_file` sailed past both gates and destroyed the other 1,800 with
   * no preview, since bypass is the app's mode. The read that produced that
   * state is the one the harness itself recommends in its own refusal message.
   *
   * SPANS, not one window, because a window USED to replace the last one and
   * that made the gate's own advice a dead end. Measured on a 900-line file:
   * read 1-500, refused with "400 line(s) you have not read"; do exactly what
   * the refusal says and read from 501, refused again claiming 500 unread. A
   * narrowing re-read of 100-200 after 1-500 was worse still — 799 unread,
   * after the model had been shown 500 of them. The only way through was one
   * explicit range covering the file, which for anything past
   * MAX_WINDOW_LINES does not exist.
   */
  private partial = new Map<string, { spans: Span[]; total: number }>();

  /**
   * Notices sent instead of a body for this path, since its content last
   * changed. `unchanged-read.ts` stops at `MAX_ECHOES`; the count is reset by
   * a CHANGE and not by a delivery, or three notices and one body would
   * alternate forever instead of settling.
   */
  private echoes = new Map<string, number>();

  constructor() {
    // Long-lived registry (one tracker per registerChatHandlers, not per
    // chat) — lets snapshot restores invalidate every live tracker without
    // threading a reference through main/index.
    trackerRegistry.add(this);
  }

  /** Record that a file was read (or written) with the given content. */
  recordRead(filePath: string, content: string): void {
    const sum = checksum(content);
    if (this.snapshots.get(filePath)?.checksum !== sum) this.echoes.delete(filePath);
    this.snapshots.set(filePath, {
      content,
      readAt: Date.now(),
      checksum: sum
    });
    // Reading/writing refreshes the baseline — no longer stale.
    this.stale.delete(filePath);
    // Plain recordRead means the model has the whole content: a write it
    // issued, or a refusal that handed the file back. Any earlier partial
    // view is superseded.
    this.partial.delete(filePath);
  }

  /**
   * Record a read that showed the model only lines `from`..`to` of `total`.
   *
   * The window JOINS what this path has been shown before, when the bytes are
   * the same ones — a second read of a file that changed describes lines that
   * no longer exist, so that starts over. Windows that touch or overlap merge;
   * disjoint ones are kept apart, because a bounding range over a gap would
   * claim the gap had been read, which is the unsafe direction for a guard
   * that exists to protect it. Once the spans cover the file there is no
   * partial view left and the record goes, which is what opens the write gate.
   */
  recordPartialRead(
    filePath: string,
    content: string,
    from: number,
    to: number,
    total: number
  ): void {
    const carried = this.carryForward(filePath, content);
    this.recordRead(filePath, content);
    this.setSpans(filePath, [...carried, { from, to }], total);
  }

  /**
   * Record new bytes the model itself produced, keeping what it has seen.
   *
   * `recordRead` means "the model has the whole content" and drops every
   * window to say so — true of `write_to_file`, which sends the whole file,
   * and false of a SEARCH/REPLACE edit, where the model holds the window it
   * read plus its own blocks and has still never seen the rest. Dropping the
   * windows there disarmed the write gate: read 500 of 900 lines, one
   * successful replace, then a whole-file write of 38 characters was accepted
   * and 400 unseen lines were gone.
   *
   * The spans carry over unshifted. An edit moves lines, and mapping the old
   * window onto the new text exactly would take the edit's own line arithmetic
   * for a guard whose only question is whether the model has seen the whole
   * file; an unshifted span can only UNDERSTATE what was seen once lines were
   * added, which is the safe direction for a refusal.
   */
  recordEdit(filePath: string, content: string): void {
    const prev = this.partial.get(filePath);
    this.recordRead(filePath, content);
    if (!prev) return;
    this.setSpans(filePath, prev.spans, countLines(content));
  }

  /** The spans this path keeps across a new read, or none if it moved on. */
  private carryForward(filePath: string, content: string): Span[] {
    const prev = this.partial.get(filePath);
    if (!prev) return [];
    // Same bytes or nothing: an old window describes lines that may no
    // longer exist. `total` is derived from this same text on every path,
    // so the content check is the whole of the question.
    const snap = this.snapshots.get(filePath);
    if (!snap || snap.checksum !== checksum(content) || snap.content !== content) return [];
    return prev.spans;
  }

  /** Store the merged spans, or drop the record when they cover the file. */
  private setSpans(filePath: string, spans: Span[], total: number): void {
    const merged = mergeSpans(spans, total);
    if (merged.length === 1 && merged[0]!.from <= 1 && merged[0]!.to >= total) {
      this.partial.delete(filePath);
      return;
    }
    this.partial.set(filePath, { spans: merged, total });
  }

  /** Answered a re-read of this path with a notice rather than its content. */
  noteEcho(filePath: string): void {
    this.echoes.set(filePath, (this.echoes.get(filePath) ?? 0) + 1);
  }

  /** How many notices this path has been answered with since it last changed. */
  echoCount(filePath: string): number {
    return this.echoes.get(filePath) ?? 0;
  }

  /** What the model has seen of this file, when it has seen only part of it. */
  seenExtent(filePath: string): SeenExtent | null {
    const rec = this.partial.get(filePath);
    return rec ? extentOf(rec.spans, rec.total) : null;
  }

  /**
   * Mark a path as externally changed. The snapshot is kept so the agent
   * can still retrieve the last-read content, but `hasChangedSince` will
   * return true regardless of content equality until the next `recordRead`.
   */
  markStale(filePath: string): void {
    if (this.snapshots.has(filePath)) {
      this.stale.add(filePath);
    }
  }

  /**
   * Returns true when `currentContent` differs from the snapshot recorded
   * by the most recent `recordRead` call for this path.
   * Returns false when the path is unknown (never read before).
   */
  hasChangedSince(filePath: string, currentContent: string): boolean {
    const snap = this.snapshots.get(filePath);
    if (!snap) return false;
    // Externally stale-marked paths always report changed.
    if (this.stale.has(filePath)) return true;
    // Fast path: checksum mismatch → definitely changed.
    if (snap.checksum !== checksum(currentContent)) return true;
    // Slow path: full equality check as confirmation.
    return snap.content !== currentContent;
  }

  /**
   * Whether the bytes on disk differ from the ones the model was given —
   * content only, ignoring the external-change flag.
   *
   * `hasChangedSince` answers true for a flagged path whatever it now holds,
   * which is right for the diff overlay: it has no bytes to compare against
   * and a banner costs nothing if it is wrong. It is the wrong question for a
   * GATE on a write. The watcher fires on the agent's own writes too, a
   * debounce after `recordRead` cleared the flag, so a second write to a file
   * the agent itself had just written would be refused for a change nobody
   * made.
   */
  contentDiffersFromLastRead(filePath: string, currentContent: string): boolean {
    const snap = this.snapshots.get(filePath);
    if (!snap) return false;
    if (snap.checksum !== checksum(currentContent)) return true;
    return snap.content !== currentContent;
  }

  /** Timestamp (ms epoch) of the most recent recordRead for this path. */
  lastTouched(filePath: string): number | undefined {
    return this.snapshots.get(filePath)?.readAt;
  }

  /** All paths that have been recorded at least once this session. */
  knownPaths(): string[] {
    return Array.from(this.snapshots.keys());
  }

  /**
   * True when this path has been observed (read or written) at least once
   * in the current session. Used by edit tools to enforce the
   * read-before-edit invariant — editing a file without first reading it
   * is forbidden, because the model would be operating on hallucinated
   * content and racing with external changes.
   */
  hasBeenRead(filePath: string): boolean {
    return this.snapshots.has(filePath);
  }

  /**
   * True when the watcher has flagged the path as externally changed AND
   * we have a snapshot for it. Distinct from `hasChangedSince` because it
   * doesn't require the caller to have the current bytes — the diff
   * approval flow uses this to surface the "file changed on disk" banner
   * without re-reading from disk first.
   */
  isStale(filePath: string): boolean {
    return this.snapshots.has(filePath) && this.stale.has(filePath);
  }

  /**
   * Drop the read record for a path entirely, so `hasBeenRead` goes false
   * and the next edit is refused until the model reads the file again.
   *
   * Distinct from `markStale`, and deliberately stronger. Stale means "the
   * bytes moved under us" — the model's knowledge is still roughly right, so
   * the external-change guard is enough. This means "the model no longer has
   * the content", which is what compaction does when it clips a read_file
   * result out of the history: the invariant's premise is gone, so its
   * bookkeeping has to go with it. The refusal that follows hands the content
   * back, so forgetting costs a re-read at most, never a wrong edit.
   */
  forgetRead(filePath: string): void {
    this.snapshots.delete(filePath);
    this.stale.delete(filePath);
    // No read record, so there is no partial view of one either.
    this.partial.delete(filePath);
  }

  /**
   * Mark EVERY known path stale — a snapshot restore rewrote the tree
   * underneath the agent, so all last-read content is suspect. Snapshots
   * are kept (edits re-read from disk anyway); the stale flag routes the
   * change through the external-change guards instead of letting the model
   * act on pre-restore knowledge silently.
   */
  markAllStale(): void {
    for (const path of this.snapshots.keys()) this.stale.add(path);
  }

  /** Clear all state — called on chat reset. */
  clear(): void {
    this.snapshots.clear();
    this.stale.clear();
    // Both of these are statements ABOUT a snapshot, so neither outlives one.
    this.partial.clear();
    this.echoes.clear();
  }
}

/** Every live tracker — see constructor note. */
const trackerRegistry = new Set<FileStateTracker>();

/** Invalidate every live tracker's read-state (workspace-wide rewrites:
 *  snapshot restore, /undo, rewind_to_turn). */
export function invalidateAllFileState(): void {
  for (const t of trackerRegistry) t.markAllStale();
}

/**
 * Sort, clamp and merge spans. Touching counts as overlapping: 1-500 and
 * 501-900 are one run of 1-900, which is the whole point — that pair is what
 * the write gate's own advice produces.
 */
function mergeSpans(spans: Span[], total: number): Span[] {
  const clean = spans
    .map((s) => ({ from: Math.max(1, s.from), to: Math.min(total, s.to) }))
    .filter((s) => s.to >= s.from)
    .sort((a, b) => a.from - b.from || a.to - b.to);

  const merged: Span[] = [];
  for (const span of clean) {
    const last = merged[merged.length - 1];
    if (last && span.from <= last.to + 1) last.to = Math.max(last.to, span.to);
    else merged.push({ ...span });
  }
  return merged;
}

/** The derived view of a span list — what every caller actually asks. */
function extentOf(spans: readonly Span[], total: number): SeenExtent {
  let seenLines = 0;
  for (const s of spans) seenLines += s.to - s.from + 1;
  const first = spans[0];
  const gapStart = first && first.from <= 1 ? first.to + 1 : 1;
  return { spans, total, seenLines, gapStart };
}

/** Lines in a text, counted the way `read_file` counts them. */
function countLines(text: string): number {
  return text.split(/\r?\n/).length;
}

/** Lightweight non-cryptographic checksum: sum of char codes mod 2^32. */
function checksum(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) {
    // biome-ignore lint: bitwise intentional for fast hash
    h = (h + s.charCodeAt(i)) >>> 0;
  }
  return h;
}
