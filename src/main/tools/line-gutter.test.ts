import { describe, it, expect } from 'vitest';
import { numberLines, gutterWidth } from './line-gutter';

/**
 * What the line numbers cost.
 *
 * Every numbered block this app sends the model was `String(n).padStart(6)`
 * plus a tab — seven characters a line, whatever the file. Measured across
 * every `read_file` result in this machine's archive (85 results, 7,077
 * numbered lines, 2026-09-22):
 *
 *   gutter as shipped        49,539 chars  ~12,385 tokens   18.6% of the body
 *   padded to the widest     27,681 chars  ~ 6,920 tokens
 *   difference               21,858 chars  ~ 5,465 tokens   44% of the gutter
 *
 * No line in the archive needed more than four digits, so two of the six
 * columns have never once been used. The numbers are earned — they are how
 * the model cites `file:line` and how `replace_in_file` is aimed — but the
 * padding is not: aligning to the widest number the block actually shows
 * keeps every column straight and drops the rest. `read_file` is the largest
 * single consumer of tool-result characters in the archive at 61%, so this is
 * where a fifth of it was going.
 */

describe('gutterWidth', () => {
  it('is the digits of the largest number the block will show', () => {
    expect(gutterWidth(9)).toBe(1);
    expect(gutterWidth(10)).toBe(2);
    expect(gutterWidth(999)).toBe(3);
    expect(gutterWidth(1000)).toBe(4);
  });

  it('never narrows below one column, so an empty block still aligns', () => {
    // A window whose slice is empty shows no rows at all, but the width is
    // computed before that is known and must not be 0 or negative.
    expect(gutterWidth(0)).toBe(1);
    expect(gutterWidth(-5)).toBe(1);
  });
});

describe('numberLines', () => {
  it('numbers from the line the window starts at, not from one', () => {
    expect(numberLines(['a', 'b'], 41)).toBe('41\ta\n42\tb');
  });

  it('right-aligns every row to the widest number in the block', () => {
    // The alignment is the reason padding exists at all; what changes is how
    // much of it is spent.
    expect(numberLines(['a', 'b'], 9)).toBe(' 9\ta\n10\tb');
  });

  it('spends no column the block does not use', () => {
    // The whole measurement: a 200-line file used six columns and needed
    // three.
    const out = numberLines(Array.from({ length: 200 }, () => 'x'), 1);
    const rows = out.split('\n');
    expect(rows[0]).toBe('  1\tx');
    expect(rows[199]).toBe('200\tx');
    expect(out.length, 'the gutter is wider than the block needs').toBe(
      200 * ('200'.length + 1 + 'x'.length) + 199
    );
  });

  it('leaves the line itself exactly as it was', () => {
    // Tabs, trailing spaces and empty lines are content. A read that tidies
    // what it shows is a read the model cannot edit against.
    expect(numberLines(['\tif (x) {  ', ''], 1)).toBe('1\t\tif (x) {  \n2\t');
  });

  it('answers an empty block with an empty string, not a stray newline', () => {
    expect(numberLines([], 1)).toBe('');
  });
});
