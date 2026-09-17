import { describe, it, expect } from 'vitest';
import { describeMatchFailures, type MatchFailure } from './file-ops';
import { faultShapeOf } from '../telemetry/tool-metrics';

/**
 * A SEARCH miss teaches its own fix, not a count.
 *
 * `faultShapeOf` keeps the FIRST LINE of a failure and blanks every number, so
 * the head line is the whole of what the telemetry — and therefore Marginalia's
 * pitfalls section — ever learns. While that line was
 * `Failed to match 1/3 block(s).` every SEARCH miss in a workspace collapsed to
 * one shape: `Failed to match <n>/<n> block(s).`
 *
 * Measured on this machine, `replace_in_file` is the highest-fault tool in the
 * app — 9 faults in 81 calls, an 11% rate that sits under `hints()`'s 30%
 * threshold and so never reaches the prompt at all. The one lesson it could
 * have taught was a number. The store's own comment draws the line: a rate
 * "teaches hesitation", a shape "teaches the fix".
 */

const miss = (over: Partial<MatchFailure> = {}): MatchFailure => ({
  search: 'export function thing() {',
  nearest: null,
  ...over,
});

const head = (msg: string): string => msg.split('\n')[0]!;

describe('describeMatchFailures head line', () => {
  it('names an ambiguous block, whose fix is more surrounding context', () => {
    const msg = describeMatchFailures([miss({ ambiguous: [10, 40] })], 1);
    expect(head(msg)).toMatch(/matched more than one place/);
  });

  it('names a near miss, whose fix is copying from the region shown', () => {
    const msg = describeMatchFailures(
      [miss({ nearest: { startLine: 12, lines: ['export function thin() {'] } })],
      1
    );
    expect(head(msg)).toMatch(/nearest region shown/);
  });

  it('names a total miss, whose fix is reading the file again', () => {
    expect(head(describeMatchFailures([miss()], 1))).toMatch(/nothing in the file resembles it/);
  });

  it('still counts the blocks, which is what the body needs', () => {
    expect(head(describeMatchFailures([miss(), miss()], 3))).toMatch(/2\/3 block\(s\)/);
  });
});

describe('the shapes the telemetry keeps', () => {
  it('gives the three causes three shapes instead of one', () => {
    const shapes = new Set(
      [
        describeMatchFailures([miss({ ambiguous: [10, 40] })], 1),
        describeMatchFailures(
          [miss({ nearest: { startLine: 12, lines: ['export function thin() {'] } })],
          1
        ),
        describeMatchFailures([miss()], 1),
      ].map((m) => faultShapeOf(m))
    );
    expect(shapes.size).toBe(3);
  });

  it('still folds the same cause at different counts into one shape', () => {
    // Which is the whole point of blanking numbers: two misses and five misses
    // of the same kind are one lesson, not two.
    const a = faultShapeOf(describeMatchFailures([miss(), miss()], 5));
    const b = faultShapeOf(describeMatchFailures([miss()], 2));
    expect(a).toBe(b);
  });

  it('keeps the cause through the shape, not just the digits', () => {
    const shape = faultShapeOf(describeMatchFailures([miss({ ambiguous: [1, 2] })], 1));
    expect(shape).toMatch(/matched more than one place/);
    expect(shape).toMatch(/<n>/);
  });
});
