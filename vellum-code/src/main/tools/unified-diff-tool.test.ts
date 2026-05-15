import { describe, it, expect } from 'vitest';
import { applyUnifiedDiff } from './unified-diff-tool';

describe('applyUnifiedDiff', () => {
  it('applies a single-hunk insertion', () => {
    const source = ['line1', 'line2', 'line3'].join('\n');
    const diff = [
      '@@ -1,3 +1,4 @@',
      ' line1',
      '+inserted',
      ' line2',
      ' line3',
    ].join('\n');
    const out = applyUnifiedDiff(source, diff);
    expect(out).toBe(['line1', 'inserted', 'line2', 'line3'].join('\n'));
  });

  it('applies a deletion', () => {
    const source = ['a', 'b', 'c', 'd'].join('\n');
    const diff = [
      '@@ -1,4 +1,3 @@',
      ' a',
      '-b',
      ' c',
      ' d',
    ].join('\n');
    expect(applyUnifiedDiff(source, diff)).toBe(['a', 'c', 'd'].join('\n'));
  });

  it('applies a replacement (- then +)', () => {
    const source = ['old1', 'old2', 'tail'].join('\n');
    const diff = [
      '@@ -1,3 +1,3 @@',
      '-old1',
      '-old2',
      '+new1',
      '+new2',
      ' tail',
    ].join('\n');
    expect(applyUnifiedDiff(source, diff)).toBe(['new1', 'new2', 'tail'].join('\n'));
  });

  it('applies multiple hunks in correct order (reverse application)', () => {
    const source = ['a', 'b', 'c', 'd', 'e', 'f'].join('\n');
    const diff = [
      '@@ -1,2 +1,2 @@',
      '-a',
      '+A',
      ' b',
      '@@ -5,2 +5,2 @@',
      '-e',
      '+E',
      ' f',
    ].join('\n');
    expect(applyUnifiedDiff(source, diff)).toBe(['A', 'b', 'c', 'd', 'E', 'f'].join('\n'));
  });

  it('throws on context mismatch', () => {
    const source = ['a', 'b', 'c'].join('\n');
    const diff = [
      '@@ -1,3 +1,3 @@',
      ' a',
      '-WRONG',
      '+x',
      ' c',
    ].join('\n');
    expect(() => applyUnifiedDiff(source, diff)).toThrow(/context mismatch/);
  });

  it('skips leading git/email headers before the first @@', () => {
    const source = 'one\ntwo\n';
    const diff = [
      'diff --git a/f b/f',
      'index abc..def 100644',
      '--- a/f',
      '+++ b/f',
      '@@ -1,2 +1,2 @@',
      ' one',
      '-two',
      '+TWO',
    ].join('\n');
    expect(applyUnifiedDiff(source, diff)).toBe('one\nTWO\n');
  });

  it('throws when no @@ hunk is found', () => {
    expect(() => applyUnifiedDiff('x', 'not a diff')).toThrow(/no hunks parsed/);
  });

  it('throws on malformed hunk header', () => {
    expect(() => applyUnifiedDiff('x', '@@ broken @@\n x')).toThrow(/malformed hunk header/);
  });
});
