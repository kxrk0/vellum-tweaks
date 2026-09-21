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

/**
 * The anchor is an ALIGNMENT, and `indexOf` is a guess at one.
 *
 * `nearestRegion` anchors on the first NON-BLANK line of the SEARCH; this
 * function anchored on `wanted[0]`, whatever that is. The two disagree in two
 * ordinary cases, and when they do the walk is offset — so every comparison
 * after it is between unrelated lines and the report names a specific file
 * line, prints two sides, and says "Fix that line". A region dump is verbose;
 * this is wrong, which is worse, and it replaced the dump.
 */
describe('firstDivergence aligns on the block, not on the first hit', () => {
  it('ignores a leading blank line, which is what built the region', () => {
    // A model padding its block is ordinary, and `nearestRegion` skips those
    // — it anchors on the first NON-BLANK line, which is how the window came
    // to sit where it does. Anchoring on `wanted[0]` instead lands on the
    // region's own first blank, at a different offset, and everything after
    // it is compared against an unrelated line.
    const search = ['', 'def main():', '    x = 1'].join('\n');
    const d = firstDivergence(
      search,
      region(54, ['', '    return pos', '', 'def main():', '    x = 2'])
    )!;
    expect(d).not.toBeNull();
    expect(d.sent).toBe('    x = 1');
    expect(d.found).toBe('    x = 2');
    expect(d.fileLine).toBe(58);
  });

  it('and picks the occurrence that actually agrees when the first line repeats', () => {
    // `}` opens the SEARCH and appears three times in the region. Taking the
    // first one aligns the block against the wrong function.
    const search = ['}', '', 'function b() {', '  return 2;'].join('\n');
    const d = firstDivergence(
      search,
      region(10, ['}', '', 'function a() {', '  return 1;', '}', '', 'function b() {', '  return 3;'])
    )!;
    expect(d).not.toBeNull();
    expect(d.sent).toBe('  return 2;');
    expect(d.found).toBe('  return 3;');
    expect(d.fileLine).toBe(17);
  });

  it('and still points when the padding reaches above the window', () => {
    // The region begins AT the match — `nearestRegion` centres on the anchor
    // and there is nothing above it to compare the model's blank lines
    // against. Anchoring on `wanted[0]` finds no blank line here at all and
    // gives up, so the precise line is lost and the region is dumped instead.
    const search = ['', '', 'def f():', '    a = 1'].join('\n');
    const d = firstDivergence(search, region(57, ['def f():', '    a = 2']))!;
    expect(d).not.toBeNull();
    expect(d.sent).toBe('    a = 1');
    expect(d.found).toBe('    a = 2');
    expect(d.fileLine).toBe(58);
  });

  it('reports a leading blank the file does not have, when there is room to see it', () => {
    const d = firstDivergence(['', 'def f():'].join('\n'), region(10, ['x = 1', 'def f():']))!;
    expect(d).not.toBeNull();
    expect(d.searchLine).toBe(1);
    expect(d.sent).toBe('');
    expect(d.found).toBe('x = 1');
  });

  it('keeps the earliest placement when two agree equally', () => {
    // Nothing distinguishes them, so the answer has to be deterministic — and
    // the earliest is what this did before the alignment was a search.
    const d = firstDivergence(
      ['def f():', '    a = 1'].join('\n'),
      region(20, ['def f():', '    a = 2', 'z', 'def f():', '    a = 3'])
    )!;
    expect(d.fileLine).toBe(21);
    expect(d.found).toBe('    a = 2');
  });

  it('answers nothing for a SEARCH with no line to anchor on', () => {
    // Unreachable through `replace_in_file` — `nearestRegion` returns null for
    // the same input, so `nearest` is null one guard earlier — but this is
    // exported and called directly, and an all-blank anchor matches every
    // blank line in the region.
    expect(firstDivergence('\n\n', region(1, ['', '', 'x']))).toBeNull();
  });

  it('never names a line the region holds, correctly, further down', () => {
    // The property behind both cases, and the one that makes the whole
    // message worth printing: the line it tells the model to change must be
    // a line the file really disagrees with. Under a wrong alignment it
    // named `def main():` — which sits in the region, spelled exactly as
    // sent — and said "Fix that line to what the file has".
    const search = ['', 'def main():', '    x = 1'].join('\n');
    const d = firstDivergence(search, region(54, ['', '    return pos', '', 'def main():', '    x = 2']))!;
    expect(d.sent).not.toBe('def main():');
  });
});
