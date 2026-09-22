// @vitest-environment node
// This file asserts on pure functions and never touches the DOM, so it
// skips the jsdom environment. See `jsdom-gaps.test.ts` for what that
// environment provides when a file does need it.
import { describe, it, expect } from 'vitest';
import { computeLineDiff } from './line-diff';
import { splitHunks, composeSelected, hunkRange, rejectionSummary } from './diff-hunks';

const ORIGINAL = ['one', 'two', 'three', 'four', 'five'].join('\n');
/** Two separate edits: line 2 rewritten, a line appended after 'five'. */
const PROPOSED = ['one', 'TWO', 'three', 'four', 'five', 'six'].join('\n');

describe('splitHunks', () => {
  it('groups consecutive changed rows and leaves context alone', () => {
    const hunks = splitHunks(computeLineDiff(ORIGINAL, PROPOSED));
    expect(hunks).toHaveLength(2);
    expect(hunks[0]).toMatchObject({ id: 0, added: 1, removed: 1, oldStart: 2 });
    expect(hunks[1]).toMatchObject({ id: 1, added: 1, removed: 0, oldStart: null, newStart: 6 });
  });

  it('returns no hunks for identical content', () => {
    expect(splitHunks(computeLineDiff(ORIGINAL, ORIGINAL))).toEqual([]);
  });

  it('treats a new file as one insertion hunk', () => {
    const hunks = splitHunks(computeLineDiff('', 'a\nb'));
    expect(hunks).toHaveLength(1);
    expect(hunks[0]).toMatchObject({ added: 2, removed: 0, newStart: 1 });
  });
});

describe('composeSelected', () => {
  const rows = computeLineDiff(ORIGINAL, PROPOSED);

  it('reproduces the proposal when nothing is rejected', () => {
    expect(composeSelected(rows, new Set())).toBe(PROPOSED);
  });

  it('reproduces the original when everything is rejected', () => {
    expect(composeSelected(rows, new Set([0, 1]))).toBe(ORIGINAL);
  });

  it('keeps the accepted hunk and restores the rejected one', () => {
    // Reject the line-2 rewrite, keep the appended line.
    expect(composeSelected(rows, new Set([0]))).toBe(
      ['one', 'two', 'three', 'four', 'five', 'six'].join('\n')
    );
    // Keep the rewrite, drop the append.
    expect(composeSelected(rows, new Set([1]))).toBe(
      ['one', 'TWO', 'three', 'four', 'five'].join('\n')
    );
  });

  it('preserves a trailing newline through a partial apply', () => {
    const withNewline = 'a\nb\n';
    const changed = 'a\nB\n';
    const r = computeLineDiff(withNewline, changed);
    expect(composeSelected(r, new Set())).toBe(changed);
    expect(composeSelected(r, new Set([0]))).toBe(withNewline);
  });

  it('handles a pure deletion hunk in both directions', () => {
    const before = 'a\nb\nc';
    const after = 'a\nc';
    const r = computeLineDiff(before, after);
    expect(composeSelected(r, new Set())).toBe(after);
    expect(composeSelected(r, new Set([0]))).toBe(before);
  });
});

describe('hunkRange', () => {
  it('names a single line and a span', () => {
    const single = splitHunks(computeLineDiff('a\nb', 'a\nB'))[0]!;
    expect(hunkRange(single)).toBe('line 2');
    const span = splitHunks(computeLineDiff('a\nb\nc\nd', 'a\nd'))[0]!;
    expect(hunkRange(span)).toBe('lines 2-3');
  });
});

describe('rejectionSummary', () => {
  const hunks = splitHunks(computeLineDiff(ORIGINAL, PROPOSED));

  it('is empty when the whole proposal lands', () => {
    expect(rejectionSummary(hunks, new Set())).toBe('');
  });

  it('names the applied count and every rejected range', () => {
    const summary = rejectionSummary(hunks, new Set([0]));
    expect(summary).toContain('applied 1 of 2 hunks');
    expect(summary).toContain('line 2 (+1/-1)');
    expect(summary).toContain('do not re-send');
  });
});
