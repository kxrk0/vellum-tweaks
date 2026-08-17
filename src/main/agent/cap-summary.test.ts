import { describe, it, expect } from 'vitest';
import { capSummary } from './compactor';
import type { TokenizeFn } from './tokenize';

/** One token per whitespace-separated word — enough to test the boundary logic. */
const words: TokenizeFn = (s: string) => (s.trim() ? s.trim().split(/\s+/).length : 0);

const para = (n: number, word: string): string =>
  Array.from({ length: n }, () => word).join(' ');

describe('capSummary', () => {
  it('leaves a summary that fits alone', () => {
    const s = 'ten words here that is well under any budget at all';
    expect(capSummary(s, 100, words)).toBe(s);
  });

  it('leaves an empty summary alone', () => {
    expect(capSummary('', 100, words)).toBe('');
  });

  it('cuts an oversized summary down to budget', () => {
    const s = para(500, 'alpha');
    const out = capSummary(s, 50, words);
    expect(words(out)).toBeLessThanOrEqual(70); // budget + the marker's words
    expect(out.length).toBeLessThan(s.length);
  });

  it('says the record is partial — a silent cut reads as complete', () => {
    const out = capSummary(para(500, 'alpha'), 50, words);
    expect(out).toContain('summary truncated');
  });

  it('cuts at a paragraph break when one is near the budget', () => {
    const s = [para(40, 'a'), para(40, 'b'), para(400, 'c')].join('\n\n');
    const out = capSummary(s, 85, words);
    // The 'c' paragraph is dropped whole rather than sliced mid-word.
    expect(out).not.toContain('c c');
    expect(out).toContain('b b');
  });

  it('falls back to a line break when there is no paragraph break', () => {
    const s = Array.from({ length: 200 }, (_, i) => `line ${i} of the record`).join('\n');
    const out = capSummary(s, 60, words);
    const body = out.split('\n\n[summary')[0]!;
    // Whatever survived ends on a complete line, not a half word.
    expect(body.endsWith('record')).toBe(true);
  });

  it('handles a budget so small nothing fits, without throwing', () => {
    const out = capSummary(para(100, 'alpha'), 1, words);
    expect(out).toContain('summary truncated');
  });

  it('is idempotent — capping an already-capped summary changes nothing', () => {
    const once = capSummary(para(500, 'alpha'), 50, words);
    expect(capSummary(once, 200, words)).toBe(once);
  });
});
