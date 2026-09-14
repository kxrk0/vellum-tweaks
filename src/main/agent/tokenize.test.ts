import { describe, it, expect } from 'vitest';
import { estimateContentBlockTokens } from './tokenize';

const len = (s: string): number => s.length;

describe('estimateContentBlockTokens', () => {
  it('counts an image block instead of returning undefined', () => {
    // Unhandled, it returned undefined, and `sum + undefined` is NaN — which
    // travelled all the way to the composer's context pill as "NaN%".
    const n = estimateContentBlockTokens(
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } },
      len
    );
    expect(Number.isFinite(n)).toBe(true);
    expect(n).toBeGreaterThan(0);
  });

  it('gives every canonical block a finite count', () => {
    // The property that matters: one unhandled member poisons the whole sum,
    // so the estimator has to answer for all of them.
    const blocks = [
      { type: 'text' as const, text: 'hello' },
      { type: 'thinking' as const, text: 'pondering' },
      { type: 'tool_use' as const, id: '1', name: 'read_file', input: { path: 'a.ts' } },
      { type: 'image' as const, source: { type: 'base64' as const, media_type: 'image/png', data: 'AA' } },
      { type: 'tool_result' as const, tool_use_id: '1', content: 'ok' },
      {
        type: 'tool_result' as const,
        tool_use_id: '2',
        content: [
          { type: 'text' as const, text: 'looked' },
          { type: 'image' as const, source: { type: 'base64' as const, media_type: 'image/png', data: 'AA' } },
        ],
      },
    ];
    const total = blocks.reduce((sum, b) => sum + estimateContentBlockTokens(b, len), 0);
    expect(Number.isFinite(total)).toBe(true);
  });
});
