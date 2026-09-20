import { describe, it, expect } from 'vitest';
import { FileStateTracker, invalidateAllFileState } from './file-state-tracker';

describe('FileStateTracker — stale-flag extension', () => {
  it('markStale / isStale: tracked path is stale after markStale', () => {
    const tracker = new FileStateTracker();
    tracker.recordRead('/project/foo.ts', 'const x = 1;');

    expect(tracker.isStale('/project/foo.ts')).toBe(false);

    tracker.markStale('/project/foo.ts');
    expect(tracker.isStale('/project/foo.ts')).toBe(true);
  });

  it('isStale returns false for an unknown path even after markStale', () => {
    // A path the agent has never read must never surface as stale — the
    // watcher is supposed to filter unknown paths, but isStale is the
    // second line of defence.
    const tracker = new FileStateTracker();
    tracker.markStale('/project/never-read.ts');
    expect(tracker.isStale('/project/never-read.ts')).toBe(false);
  });

  it('recordRead clears the stale flag', () => {
    const tracker = new FileStateTracker();
    tracker.recordRead('/project/bar.ts', 'export const y = 2;');
    tracker.markStale('/project/bar.ts');
    expect(tracker.isStale('/project/bar.ts')).toBe(true);

    // Simulates read_file calling recordRead after re-reading the file.
    tracker.recordRead('/project/bar.ts', 'export const y = 99;');
    expect(tracker.isStale('/project/bar.ts')).toBe(false);
  });

  it('clear() wipes both snapshots and stale flags', () => {
    const tracker = new FileStateTracker();
    tracker.recordRead('/project/a.ts', 'a');
    tracker.recordRead('/project/b.ts', 'b');
    tracker.markStale('/project/a.ts');

    tracker.clear();

    // After clear, hasBeenRead and isStale are both false for all paths.
    expect(tracker.hasBeenRead('/project/a.ts')).toBe(false);
    expect(tracker.hasBeenRead('/project/b.ts')).toBe(false);
    expect(tracker.isStale('/project/a.ts')).toBe(false);
  });

  it('markStale on one path does not affect other tracked paths', () => {
    const tracker = new FileStateTracker();
    tracker.recordRead('/project/x.ts', 'x');
    tracker.recordRead('/project/y.ts', 'y');
    tracker.markStale('/project/x.ts');

    expect(tracker.isStale('/project/x.ts')).toBe(true);
    expect(tracker.isStale('/project/y.ts')).toBe(false);
  });

  it('markAllStale flags every tracked path but keeps hasBeenRead', () => {
    const tracker = new FileStateTracker();
    tracker.recordRead('/project/a.ts', 'a');
    tracker.recordRead('/project/b.ts', 'b');

    tracker.markAllStale();

    expect(tracker.isStale('/project/a.ts')).toBe(true);
    expect(tracker.isStale('/project/b.ts')).toBe(true);
    // Snapshots survive — edits re-read from disk; only the freshness flag flips.
    expect(tracker.hasBeenRead('/project/a.ts')).toBe(true);
    expect(tracker.hasChangedSince('/project/a.ts', 'a')).toBe(true);
  });

  it('invalidateAllFileState reaches every live tracker (snapshot-restore hook)', () => {
    const t1 = new FileStateTracker();
    const t2 = new FileStateTracker();
    t1.recordRead('/p/one.ts', '1');
    t2.recordRead('/p/two.ts', '2');

    invalidateAllFileState();

    expect(t1.isStale('/p/one.ts')).toBe(true);
    expect(t2.isStale('/p/two.ts')).toBe(true);
  });
});


/**
 * What the model has seen of a file it read in pieces.
 *
 * A window REPLACED the last one instead of joining it, and the write gate
 * reads that record to decide whether a whole-file overwrite would destroy
 * lines nobody looked at. So the gate's own refusal named a way out that
 * could not work: "read the rest first (start_line: 501)". Measured against
 * the real tools on a 900-line file — read 1-500, refused with "400 line(s)
 * you have not read"; follow the advice and read 501-900, refused AGAIN, now
 * claiming 500 unread. Every pass moves the window forward and the advice
 * points one line further past the end.
 *
 * A read that NARROWS is the same bug facing the other way: 1-500 then
 * 100-200 left the gate claiming 799 lines unread after the model had been
 * shown 500 of them. And the refusal that hands back the neighbourhood of a
 * failed edit records a window too, so being given MORE of a file could make
 * the harness believe the model had seen LESS.
 */
const FILE = '/project/big.ts';
const NINE_HUNDRED = Array.from({ length: 900 }, (_, i) => `line ${i + 1};`).join('\n');

describe('FileStateTracker — what the model has seen', () => {
  it('joins a window that continues the last one, so the whole file counts as read', () => {
    const tracker = new FileStateTracker();
    tracker.recordPartialRead(FILE, NINE_HUNDRED, 1, 500, 900);
    expect(tracker.seenExtent(FILE)?.seenLines).toBe(500);

    // The refusal's own advice: start_line = seen.to + 1.
    tracker.recordPartialRead(FILE, NINE_HUNDRED, 501, 900, 900);

    // Nothing is left unseen, so there is no partial view to refuse on.
    expect(tracker.seenExtent(FILE)).toBeNull();
  });

  it('joins an overlapping window without counting the overlap twice', () => {
    const tracker = new FileStateTracker();
    tracker.recordPartialRead(FILE, NINE_HUNDRED, 1, 500, 900);
    tracker.recordPartialRead(FILE, NINE_HUNDRED, 400, 700, 900);

    const seen = tracker.seenExtent(FILE);
    expect(seen?.seenLines).toBe(700);
    expect(seen?.spans).toEqual([{ from: 1, to: 700 }]);
    expect(seen?.gapStart).toBe(701);
  });

  it('does not shrink what was seen when a re-read narrows', () => {
    const tracker = new FileStateTracker();
    tracker.recordPartialRead(FILE, NINE_HUNDRED, 1, 500, 900);
    tracker.recordPartialRead(FILE, NINE_HUNDRED, 100, 200, 900);

    const seen = tracker.seenExtent(FILE);
    expect(seen?.seenLines).toBe(500);
    expect(seen?.gapStart).toBe(501);
  });

  it('keeps two disjoint windows apart and points at the gap between them', () => {
    // A bounding range over the two would CLAIM the gap was read, which is
    // the unsafe direction for a gate that exists to protect it.
    const tracker = new FileStateTracker();
    tracker.recordPartialRead(FILE, NINE_HUNDRED, 1, 100, 900);
    tracker.recordPartialRead(FILE, NINE_HUNDRED, 700, 800, 900);

    const seen = tracker.seenExtent(FILE);
    expect(seen?.spans).toEqual([
      { from: 1, to: 100 },
      { from: 700, to: 800 },
    ]);
    expect(seen?.seenLines).toBe(201);
    expect(seen?.gapStart).toBe(101);
  });

  it('starts over when the bytes changed between the two reads', () => {
    // The old window describes lines that no longer exist.
    const tracker = new FileStateTracker();
    tracker.recordPartialRead(FILE, NINE_HUNDRED, 1, 500, 900);
    const shorter = Array.from({ length: 300 }, (_, i) => `other ${i + 1};`).join('\n');
    tracker.recordPartialRead(FILE, shorter, 100, 200, 300);

    const seen = tracker.seenExtent(FILE);
    expect(seen?.spans).toEqual([{ from: 100, to: 200 }]);
    expect(seen?.total).toBe(300);
  });

  it('starts over when the bytes changed but the length did not', () => {
    // The pair of checks used to mask each other: a rewrite that keeps the
    // line count is the case only the content check can answer.
    const tracker = new FileStateTracker();
    tracker.recordPartialRead(FILE, NINE_HUNDRED, 1, 500, 900);
    const rewritten = NINE_HUNDRED.replace('line 700;', 'line 700 CHANGED;');
    tracker.recordPartialRead(FILE, rewritten, 600, 700, 900);

    expect(tracker.seenExtent(FILE)?.spans).toEqual([{ from: 600, to: 700 }]);
  });

  it('a whole-file read supersedes every window, as it always did', () => {
    const tracker = new FileStateTracker();
    tracker.recordPartialRead(FILE, NINE_HUNDRED, 1, 100, 900);
    tracker.recordRead(FILE, NINE_HUNDRED);
    expect(tracker.seenExtent(FILE)).toBeNull();
  });

  it('recordEdit keeps every span while the content moves on', () => {
    const tracker = new FileStateTracker();
    tracker.recordPartialRead(FILE, NINE_HUNDRED, 1, 100, 900);
    tracker.recordPartialRead(FILE, NINE_HUNDRED, 700, 800, 900);

    const edited = NINE_HUNDRED.replace('line 50;', 'line 50 EDITED;');
    tracker.recordEdit(FILE, edited);

    expect(tracker.seenExtent(FILE)?.spans).toEqual([
      { from: 1, to: 100 },
      { from: 700, to: 800 },
    ]);
    // And the snapshot moved, or every later read would re-send the file.
    expect(tracker.hasChangedSince(FILE, edited)).toBe(false);
  });

  it('recordEdit on a file with no window leaves it whole', () => {
    const tracker = new FileStateTracker();
    tracker.recordRead(FILE, NINE_HUNDRED);
    tracker.recordEdit(FILE, 'short');
    expect(tracker.seenExtent(FILE)).toBeNull();
    expect(tracker.hasChangedSince(FILE, 'short')).toBe(false);
  });

  it('points at line 1 when the model started reading in the middle', () => {
    // The old advice was always `seen.to + 1`, so a model that read 300-400
    // of 900 was told to read on from 401 and the first 299 lines were never
    // named. The gap is where reading on begins, and here that is the top.
    const tracker = new FileStateTracker();
    tracker.recordPartialRead(FILE, NINE_HUNDRED, 300, 400, 900);
    expect(tracker.seenExtent(FILE)?.gapStart).toBe(1);
  });

  it('clear() forgets the windows too', () => {
    // It wiped snapshots and stale flags and left `partial` behind, so a path
    // carried a view of bytes from a conversation that had ended.
    const tracker = new FileStateTracker();
    tracker.recordPartialRead(FILE, NINE_HUNDRED, 1, 100, 900);
    tracker.noteEcho(FILE);
    tracker.clear();
    expect(tracker.seenExtent(FILE)).toBeNull();
    // The echo count is a statement about a snapshot too.
    expect(tracker.echoCount(FILE)).toBe(0);
  });

  it('forgetRead forgets the windows, as compaction needs', () => {
    const tracker = new FileStateTracker();
    tracker.recordPartialRead(FILE, NINE_HUNDRED, 1, 100, 900);
    tracker.forgetRead(FILE);
    expect(tracker.seenExtent(FILE)).toBeNull();
    expect(tracker.hasBeenRead(FILE)).toBe(false);
  });
});
