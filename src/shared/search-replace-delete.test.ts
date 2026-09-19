import { describe, it, expect } from 'vitest';
import { parseSearchReplace } from './search-replace';

/**
 * Deleting text was not expressible.
 *
 * Read out of this machine's archive (`scripts/mine-transcripts.mjs`), every
 * `replace_in_file` parse failure it holds, with the shape of what was sent:
 *
 *   len= 875  SEARCH=y div=y CLOSE=n  afterDiv=706  → cut mid-replacement
 *   len=1525  SEARCH=y div=y CLOSE=n  afterDiv=872  → cut mid-replacement
 *   len= 320  SEARCH=y div=y CLOSE=y  afterDiv= 16  → `=======` then the
 *                                                     closing marker: a
 *                                                     deletion
 *
 * The third had all three markers, in order, each alone on its line, and was
 * told "the markers are present but not in the order SEARCH → divider →
 * REPLACE". The block regex required a newline between the replacement and
 * the closing marker, and the divider's own newline had already been eaten —
 * so an EMPTY replacement could never match, and the only way to remove lines
 * was to rewrite the whole file with `write_to_file`.
 *
 * This repo's own rule is "no `// removed` markers — delete fully", so
 * deletion is an ordinary edit here and the tool could not do it.
 */

describe('an empty replacement', () => {
  it('parses, and means delete these lines', () => {
    const blocks = parseSearchReplace('<<<<<<< SEARCH\nold line\n=======\n>>>>>>> REPLACE');
    expect(blocks).toEqual([{ search: 'old line', replace: '' }]);
  });

  it('parses the exact diff the archive holds', () => {
    const diff =
      '<<<<<<< SEARCH\n' +
      '.dot:nth-child(2) { animation-delay: 120ms; }\n' +
      '.dot:nth-child(3) { animation-delay: 240ms; }\n' +
      '=======\n' +
      '>>>>>>> REPLACE';
    const blocks = parseSearchReplace(diff);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]!.replace).toBe('');
    expect(blocks[0]!.search).toContain('240ms');
  });

  it('deletes a multi-line block', () => {
    const blocks = parseSearchReplace('<<<<<<< SEARCH\na\nb\nc\n=======\n>>>>>>> REPLACE');
    expect(blocks).toEqual([{ search: 'a\nb\nc', replace: '' }]);
  });

  it('works beside an ordinary block in one diff', () => {
    const diff =
      '<<<<<<< SEARCH\ndrop me\n=======\n>>>>>>> REPLACE\n' +
      '<<<<<<< SEARCH\nkeep\n=======\nkept\n>>>>>>> REPLACE';
    expect(parseSearchReplace(diff)).toEqual([
      { search: 'drop me', replace: '' },
      { search: 'keep', replace: 'kept' },
    ]);
  });
});

describe('the replacement a block already had', () => {
  it('is unchanged — no newline gained or lost', () => {
    expect(parseSearchReplace('<<<<<<< SEARCH\nold\n=======\nnew\n>>>>>>> REPLACE')).toEqual([
      { search: 'old', replace: 'new' },
    ]);
  });

  it('keeps a replacement that genuinely ends in a blank line', () => {
    const blocks = parseSearchReplace('<<<<<<< SEARCH\nold\n=======\nnew\n\n>>>>>>> REPLACE');
    expect(blocks).toEqual([{ search: 'old', replace: 'new\n' }]);
  });

  it('keeps every interior newline of a long replacement', () => {
    const blocks = parseSearchReplace(
      '<<<<<<< SEARCH\nold\n=======\nline one\n\nline three\n>>>>>>> REPLACE'
    );
    expect(blocks[0]!.replace).toBe('line one\n\nline three');
  });

  it('is still empty-search safe — an empty SEARCH is not a deletion of nothing', () => {
    // An empty SEARCH would match at every position; the matcher refuses it
    // elsewhere, and the parser must not turn one into a block silently.
    const blocks = parseSearchReplace('<<<<<<< SEARCH\n\n=======\nx\n>>>>>>> REPLACE');
    expect(blocks).toEqual([{ search: '', replace: 'x' }]);
  });
});
