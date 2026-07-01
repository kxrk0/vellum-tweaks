import { describe, it, expect, vi } from 'vitest';

// logs-tool imports `app` from electron at module load.
vi.mock('electron', () => ({ app: { getPath: () => '/tmp' } }));

const { collectChronologicalTail } = await import('./logs-tool');

const BIG = 1 << 20; // effectively unlimited byte budget for ordering tests

describe('collectChronologicalTail', () => {
  it('returns a single file tail in chronological order', () => {
    const out = collectChronologicalTail([['a', 'b', 'c']], 10, BIG, null);
    expect(out).toEqual(['a', 'b', 'c']);
  });

  it('emits the OLDER rotation block first so the timeline is not scrambled (the regression)', () => {
    // filesNewestFirst: index 0 is the NEWEST file (latest lines), index 1 older.
    const newest = ['n1', 'n2'];
    const older = ['o1', 'o2'];
    const out = collectChronologicalTail([newest, older], 10, BIG, null);
    // Older file's earlier lines must precede the newer file's later lines.
    expect(out).toEqual(['o1', 'o2', 'n1', 'n2']);
  });

  it('caps at `wanted`, keeping the most recent lines (newest file wins)', () => {
    const out = collectChronologicalTail([['c', 'd'], ['a', 'b']], 2, BIG, null);
    // Budget is newest-first → the two newest lines are c,d → chronological c,d.
    expect(out).toEqual(['c', 'd']);
  });

  it('keeps only the lines that fit the byte budget (newest-first)', () => {
    // budget 4: 'yy'(2)+1=3 fits, then 'xxxxx'(5) > remaining 1 → stop.
    const out = collectChronologicalTail([['xxxxx', 'yy']], 10, 4, null);
    expect(out).toEqual(['yy']);
  });

  it('applies the grep filter while preserving chronological order', () => {
    const grep = /err/i;
    const out = collectChronologicalTail([['err: boom', 'info: ok', 'err: bad']], 10, BIG, grep);
    expect(out).toEqual(['err: boom', 'err: bad']);
  });

  it('spans the boundary: fills `wanted` from the newest file, tops up from the older one', () => {
    const newest = ['n1', 'n2'];
    const older = ['o1', 'o2', 'o3'];
    // wanted 3 → 2 newest lines (n1,n2) + 1 from older (o3, the older file's newest).
    const out = collectChronologicalTail([newest, older], 3, BIG, null);
    expect(out).toEqual(['o3', 'n1', 'n2']);
  });

  it('returns [] for no files', () => {
    expect(collectChronologicalTail([], 10, BIG, null)).toEqual([]);
  });
});
