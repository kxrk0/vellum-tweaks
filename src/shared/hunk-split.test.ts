import { describe, it, expect } from 'vitest';
import { numberHunkLines } from './hunk-split';

describe('numberHunkLines', () => {
  it('numbers each side from the header, as a reviewer cites a line', () => {
    const hunk = ['@@ -10,4 +10,5 @@ fn', ' const a = 1;', '-old();', '+fresh();', '+more();', ' return a;'].join('\n');
    expect(numberHunkLines(hunk).map((l) => [l.kind, l.newLine, l.oldLine])).toEqual([
      ['context', 10, 10],
      ['del', null, 11],
      ['add', 11, null],
      ['add', 12, null],
      ['context', 13, 12],
    ]);
  });

  it('drops the no-newline marker, which belongs to the line before it', () => {
    const hunk = ['@@ -1 +1 @@', '-a', '\\ No newline at end of file', '+b'].join('\n');
    expect(numberHunkLines(hunk).map((l) => l.text)).toEqual(['-a', '+b']);
  });

  it('is empty for something that is not a hunk', () => {
    expect(numberHunkLines('not a hunk\n+x')).toEqual([]);
  });
});
