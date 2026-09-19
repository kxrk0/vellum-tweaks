import { describe, it, expect } from 'vitest';
import { describeMatchFailures, firstDivergence, type MatchFailure } from './file-ops';

/**
 * When the SEARCH starts in the right place and stops being right somewhere.
 *
 * From this machine's archive, the shape that costs the most per failure:
 *
 *   Failed to match 1/1 block(s) — SEARCH not found, nearest region shown.
 *   SEARCH starting "def main():" is not in the file.
 *   Closest region, lines 55-151:
 *      55 |             return pos
 *      56 |
 *      57 | def main():
 *      … ninety-four more lines …
 *
 * `def main():` IS in the file, on line 57. The model had quoted a ninety-five
 * line function to replace it and one line in the middle had drifted. The
 * answer was a 4,158-character, 102-line dump of the region — the two failures
 * of this shape in the archive cost ~1,688 tokens between them — and the model
 * was left to diff it by eye.
 *
 * When the first line of the SEARCH lands somewhere, the two can be walked
 * together and the FIRST line that differs named exactly. That is two lines
 * instead of ninety-six, and it is the edit rather than a place to look for it.
 */

const miss = (over: Partial<MatchFailure> = {}): MatchFailure => ({
  search: 'a\nb\nc',
  nearest: null,
  ...over,
});

const region = (startLine: number, lines: string[]): MatchFailure['nearest'] => ({
  startLine,
  lines,
});

describe('firstDivergence', () => {
  it('names the line that stopped matching, on both sides', () => {
    const d = firstDivergence('def main():\n    x = 1\n    y = 2', region(57, [
      'def main():',
      '    x = 1',
      '    y = 3',
    ]))!;
    expect(d.searchLine).toBe(3);
    expect(d.fileLine).toBe(59);
    expect(d.sent).toBe('    y = 2');
    expect(d.found).toBe('    y = 3');
  });

  it('is nothing when the search is not anchored in the region at all', () => {
    // A region whose first line is unrelated is a guess, not an alignment;
    // walking the two together would name a difference on line 1 and teach
    // nothing.
    expect(firstDivergence('alpha\nbeta', region(10, ['gamma', 'delta']))).toBeNull();
  });

  it('is nothing when every line the region holds matches', () => {
    // The region is shorter than the SEARCH — the block ran past the end of
    // what was shown. There is no divergence to point at.
    expect(firstDivergence('a\nb\nc', region(1, ['a', 'b']))).toBeNull();
  });

  it('finds the anchor further down the region, not only at its head', () => {
    const d = firstDivergence('def main():\n    x = 1', region(55, [
      '            return pos',
      '',
      'def main():',
      '    x = 2',
    ]))!;
    expect(d.fileLine).toBe(58);
    expect(d.sent).toBe('    x = 1');
    expect(d.found).toBe('    x = 2');
  });

  it('sees a whitespace-only difference, which is the one the eye misses', () => {
    const d = firstDivergence('if x:\n\tpass', region(1, ['if x:', '    pass']))!;
    expect(d.sent).toBe('\tpass');
    expect(d.found).toBe('    pass');
  });

  it('is nothing when there is no region at all', () => {
    expect(firstDivergence('a', null)).toBeNull();
  });
});

/**
 * What a reader actually distinguishes. Collapsing runs of spaces and tabs is
 * what the eye does: if the two sides are the same after it, the report shows
 * two lines that look identical and asserts they differ.
 */
const asSeen = (line: string): string =>
  (line.split('\u2502')[1] ?? '').replace(/[ \t]+/g, ' ').trim();

describe('describeMatchFailures with a divergence', () => {
  const longRegion = region(57, [
    'def main():',
    '    screen = init()',
    '    clock = Clock()',
    ...Array.from({ length: 90 }, (_, i) => `    step_${i}()`),
  ]);

  it('says where the two stopped agreeing instead of dumping the region', () => {
    const search = ['def main():', '    screen = init()', '    clock = Timer()'].join('\n');
    const msg = describeMatchFailures([miss({ search, nearest: longRegion })], 1);
    expect(msg).toContain('line 59');
    expect(msg).toContain('clock = Timer()');
    expect(msg).toContain('clock = Clock()');
    expect(msg.split('\n').length).toBeLessThan(12);
  });

  /**
   * The report prints two lines and lets the reader compare them. When they
   * differ only in characters that do not print, it prints two lines that
   * LOOK THE SAME and says they disagree.
   *
   * Measured in this machine's archive: of 63 execute_command calls, 18 —
   * 29% — are `cat -A script.js` and `sed -n '12p' script.js | cat -A`. That
   * is the model asking the shell for the bytes of one line, which is the
   * move left when the report names line 12 and shows two identical lines.
   */
  it('shows the difference when it is one the eye cannot see', () => {
    const msg = describeMatchFailures(
      [miss({
        search: 'if x:\n\tpass',
        nearest: region(11, ['if x:', '    pass']),
      })],
      1
    );
    const lines = msg.split('\n');
    const sent = lines.find((l) => l.startsWith('  you sent'))!;
    const found = lines.find((l) => l.startsWith('  the file'))!;
    expect(asSeen(sent)).not.toBe(asSeen(found));
  });

  it('shows trailing whitespace, which is invisible at the end of a line', () => {
    const msg = describeMatchFailures(
      [miss({
        search: 'const a = 1;\nconst b = 2;  ',
        nearest: region(4, ['const a = 1;', 'const b = 2;']),
      })],
      1
    );
    const lines = msg.split('\n');
    const sent = lines.find((l) => l.startsWith('  you sent'))!;
    const found = lines.find((l) => l.startsWith('  the file'))!;
    expect(asSeen(sent)).not.toBe(asSeen(found));
  });

  it('shows a tab that stands against nothing at all', () => {
    // The space marks alone cannot carry this one: with no whitespace on the
    // other side there is nothing to mark, so the tab itself has to show.
    const msg = describeMatchFailures(
      [miss({
        search: 'if x:\n\tpass',
        nearest: region(11, ['if x:', 'pass']),
      })],
      1
    );
    const lines = msg.split('\n');
    const sent = lines.find((l) => l.startsWith('  you sent'))!;
    const found = lines.find((l) => l.startsWith('  the file'))!;
    expect(asSeen(sent)).not.toBe(asSeen(found));
  });

  it('leaves an ordinary line exactly as it was', () => {
    const msg = describeMatchFailures(
      [miss({
        search: 'def main():\n    clock = Timer()',
        nearest: region(57, ['def main():', '    clock = Clock()']),
      })],
      1
    );
    expect(msg).toContain('    clock = Timer()');
    expect(msg).toContain('    clock = Clock()');
  });

  it('still dumps the region when nothing anchors, because then there is nowhere to point', () => {
    const msg = describeMatchFailures(
      [miss({ search: 'nothing\nlike\nthis', nearest: region(57, ['def main():', '    x = 1']) })],
      1
    );
    expect(msg).toContain('Closest region');
    expect(msg).toContain('def main():');
  });

  it('keeps the head line, so the fault shape is unchanged', () => {
    // `faultShapeOf` keeps the first line. Changing it would split this
    // failure into two shapes in the telemetry and in Marginalia's pitfalls.
    const search = ['def main():', '    a = 1'].join('\n');
    const msg = describeMatchFailures([miss({ search, nearest: region(57, ['def main():', '    a = 2']) })], 1);
    expect(msg.split('\n')[0]).toBe(
      'Failed to match 1/1 block(s) — SEARCH not found, nearest region shown.'
    );
  });

  it('leaves the ambiguous case alone', () => {
    const msg = describeMatchFailures([miss({ ambiguous: [10, 40] })], 1);
    expect(msg).toMatch(/matches 2 places/);
  });
});
