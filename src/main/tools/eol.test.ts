import { describe, it, expect } from 'vitest';
import { normalizeEol, detectEol, applyEol, parseSearchReplace } from './file-ops';

/**
 * Line endings in the edit path.
 *
 * On Windows with `core.autocrlf=true` every source file on disk is CRLF while
 * the model writes plain \n. The failure was selective, which is why it went
 * unnoticed: a single-line SEARCH still matched (the \r sits past the needle),
 * a multi-line one never did.
 */

describe('detectEol', () => {
  it('reads the style a file already uses', () => {
    expect(detectEol('a\r\nb\r\n')).toBe('\r\n');
    expect(detectEol('a\nb\n')).toBe('\n');
  });

  it('treats a file with no newline as \\n', () => {
    expect(detectEol('single line')).toBe('\n');
  });

  it('calls a mixed file CRLF — that is the style to preserve', () => {
    expect(detectEol('a\r\nb\nc')).toBe('\r\n');
  });
});

describe('normalizeEol / applyEol', () => {
  it('round-trips CRLF without doubling the \\r', () => {
    const original = 'a\r\nb\r\nc';
    expect(applyEol(normalizeEol(original), '\r\n')).toBe(original);
  });

  it('round-trips LF', () => {
    const original = 'a\nb\nc';
    expect(applyEol(normalizeEol(original), '\n')).toBe(original);
  });

  it('does not double \\r when applying CRLF to text that already has it', () => {
    // The naive `replace(/\n/g, '\r\n')` on un-normalised text yields \r\r\n.
    expect(applyEol('a\r\nb', '\r\n')).toBe('a\r\nb');
  });
});

describe('parseSearchReplace', () => {
  const LF = '<<<<<<< SEARCH\nconst a = 1;\n=======\nconst a = 2;\n>>>>>>> REPLACE';

  it('parses a plain LF diff', () => {
    expect(parseSearchReplace(LF)).toEqual([{ search: 'const a = 1;', replace: 'const a = 2;' }]);
  });

  it('parses a CRLF diff — it used to return ZERO blocks', () => {
    // The markers were matched against a literal \n, so a model that emitted
    // \r\n got "check the marker syntax" for a syntactically perfect diff.
    const crlf = LF.replace(/\n/g, '\r\n');
    expect(parseSearchReplace(crlf)).toEqual([{ search: 'const a = 1;', replace: 'const a = 2;' }]);
  });

  it('parses a multi-block CRLF diff', () => {
    const two =
      '<<<<<<< SEARCH\r\nfoo\r\n=======\r\nbar\r\n>>>>>>> REPLACE\r\n' +
      '<<<<<<< SEARCH\r\nbaz\r\n=======\r\nqux\r\n>>>>>>> REPLACE';
    expect(parseSearchReplace(two)).toHaveLength(2);
  });

  it('keeps interior blank lines in a block', () => {
    const withBlank = '<<<<<<< SEARCH\r\na\r\n\r\nb\r\n=======\r\nc\r\n>>>>>>> REPLACE';
    expect(parseSearchReplace(withBlank)[0]!.search).toBe('a\n\nb');
  });
});

describe('matching in normalised space', () => {
  // What the tool now does: normalise the file, match, restore the ending.
  const crlfFile = 'line one\r\nconst x = 1;\r\nconst y = 2;\r\nline four\r\n';

  it('finds a multi-line block that a raw CRLF buffer hides', () => {
    const search = 'const x = 1;\nconst y = 2;';
    expect(crlfFile.includes(search)).toBe(false); // the bug
    expect(normalizeEol(crlfFile).includes(search)).toBe(true); // the fix
  });

  it('writes the file back in its original style', () => {
    const normalised = normalizeEol(crlfFile);
    const edited = normalised.replace('const x = 1;', 'const x = 9;');
    const written = applyEol(edited, detectEol(crlfFile));
    expect(written).toContain('const x = 9;\r\n');
    expect(written).not.toContain('\r\r');
    // Only the edited line differs — no whole-file line-ending churn.
    expect(written.split('\r\n')).toHaveLength(crlfFile.split('\r\n').length);
  });
});
