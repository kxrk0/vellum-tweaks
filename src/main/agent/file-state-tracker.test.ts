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
