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

  /** Record that a file was read (or written) with the given content. */
  recordRead(filePath: string, content: string): void {
    this.snapshots.set(filePath, {
      content,
      readAt: Date.now(),
      checksum: checksum(content)
    });
  }

  /**
   * Returns true when `currentContent` differs from the snapshot recorded
   * by the most recent `recordRead` call for this path.
   * Returns false when the path is unknown (never read before).
   */
  hasChangedSince(filePath: string, currentContent: string): boolean {
    const snap = this.snapshots.get(filePath);
    if (!snap) return false;
    // Fast path: checksum mismatch → definitely changed.
    if (snap.checksum !== checksum(currentContent)) return true;
    // Slow path: full equality check as confirmation.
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

  /** Clear all state — called on chat reset. */
  clear(): void {
    this.snapshots.clear();
  }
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
