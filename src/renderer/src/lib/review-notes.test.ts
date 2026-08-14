import { describe, it, expect } from 'vitest';
import { buildReviewMessage } from './review-notes';
import type { DiffNote } from '../components/chat/GitDiffText';

function note(file: string, line: number, code: string, text: string): DiffNote {
  return {
    anchor: { file, newLine: line, oldLine: null, commentable: true },
    code,
    text
  };
}

describe('buildReviewMessage', () => {
  it('is empty with no notes so the caller can skip sending', () => {
    expect(buildReviewMessage([])).toBe('');
  });

  it('names each location, quotes the line and carries the instruction', () => {
    const out = buildReviewMessage([note('src/a.ts', 12, '+  const x = 1;', 'use useMemo')]);
    expect(out).toContain('src/a.ts:12');
    expect(out).toContain('`const x = 1;`');
    expect(out).toContain('use useMemo');
  });

  it('strips the diff marker from the quoted line', () => {
    const out = buildReviewMessage([note('a.ts', 1, '-  old();', 'restore this')]);
    expect(out).toContain('`old();`');
    expect(out).not.toContain('`-  old();`');
  });

  it('orders by file then line, not by click order', () => {
    const out = buildReviewMessage([
      note('src/z.ts', 3, '+z', 'third'),
      note('src/a.ts', 40, '+a40', 'second'),
      note('src/a.ts', 2, '+a2', 'first')
    ]);
    expect(out.indexOf('first')).toBeLessThan(out.indexOf('second'));
    expect(out.indexOf('second')).toBeLessThan(out.indexOf('third'));
    expect(out).toContain('1. src/a.ts:2');
    expect(out).toContain('3. src/z.ts:3');
  });

  it('addresses the agent as a review, not as a fresh request', () => {
    const out = buildReviewMessage([note('a.ts', 1, '+a', 'fix')]);
    expect(out.startsWith('Review notes on your changes')).toBe(true);
  });
});
