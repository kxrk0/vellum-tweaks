import { describe, it, expect } from 'vitest';
import { orphanedHashes } from './blob-gc';

describe('orphanedHashes', () => {
  it('returns candidates that no surviving manifest references', () => {
    const candidates = new Set(['h1', 'h2', 'h3']);
    const surviving = [
      { 'a.ts': 'h1' }, // h1 still referenced
      { 'b.ts': 'hX' }
    ];
    // h2 + h3 are orphaned; h1 survives.
    expect(orphanedHashes(candidates, surviving).sort()).toEqual(['h2', 'h3']);
  });

  it('returns all candidates when nothing survives', () => {
    expect(orphanedHashes(new Set(['h1', 'h2']), []).sort()).toEqual(['h1', 'h2']);
  });

  it('returns none when every candidate is still referenced (CAS sharing across chats)', () => {
    const candidates = new Set(['shared']);
    const surviving = [{ 'other-chat-file.ts': 'shared' }];
    expect(orphanedHashes(candidates, surviving)).toEqual([]);
  });

  it('treats a hash referenced by ANY remaining manifest as kept', () => {
    const candidates = new Set(['h1', 'h2']);
    const surviving = [{ 'x.ts': 'h2' }, { 'y.ts': 'zzz' }, { 'z.ts': 'h1' }];
    expect(orphanedHashes(candidates, surviving)).toEqual([]);
  });

  it('returns [] for an empty candidate set without scanning', () => {
    let scanned = false;
    const manifests = {
      [Symbol.iterator]() {
        scanned = true;
        return [][Symbol.iterator]();
      }
    } as Iterable<Record<string, string>>;
    expect(orphanedHashes(new Set(), manifests)).toEqual([]);
    expect(scanned).toBe(false);
  });

  it('handles a manifest with multiple blobs', () => {
    const candidates = new Set(['a', 'b', 'c', 'd']);
    const surviving = [{ 'f1': 'a', 'f2': 'c' }];
    expect(orphanedHashes(candidates, surviving).sort()).toEqual(['b', 'd']);
  });

  it('chat-delete purge: a deleted chat\'s unique blobs are freed, shared ones kept', () => {
    // SnapshotStore.purgeChat gathers every hash a chat\'s snapshots referenced,
    // deletes those rows, then scans the OTHER chats\' manifests. Blobs only the
    // deleted chat used become orphans; blobs another chat still references stay.
    const deletedChatHashes = new Set(['only-deleted-1', 'only-deleted-2', 'shared-with-other']);
    const survivingChatManifests = [
      { 'src/a.ts': 'shared-with-other', 'src/b.ts': 'other-unique' },
      { 'src/c.ts': 'other-2' },
    ];
    expect(orphanedHashes(deletedChatHashes, survivingChatManifests).sort()).toEqual([
      'only-deleted-1',
      'only-deleted-2',
    ]);
  });
});
