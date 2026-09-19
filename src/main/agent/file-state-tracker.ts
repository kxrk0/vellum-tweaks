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
   */
  private partial = new Map<string, { from: number; to: number; total: number }>();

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
   * A window that covers the file is an ordinary `recordRead`.
   */
  recordPartialRead(
    filePath: string,
    content: string,
    from: number,
    to: number,
    total: number
  ): void {
    this.recordRead(filePath, content);
    if (from > 1 || to < total) this.partial.set(filePath, { from, to, total });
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
  seenExtent(filePath: string): { from: number; to: number; total: number } | null {
    return this.partial.get(filePath) ?? null;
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
  }
}

/** Every live tracker — see constructor note. */
const trackerRegistry = new Set<FileStateTracker>();

/** Invalidate every live tracker's read-state (workspace-wide rewrites:
 *  snapshot restore, /undo, rewind_to_turn). */
export function invalidateAllFileState(): void {
  for (const t of trackerRegistry) t.markAllStale();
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
