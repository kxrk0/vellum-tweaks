import { describe, it, expect } from 'vitest';
import { truncateToolOutput, TOOL_RESULT_MAX_CHARS } from './trim-output';

/** 500 lines of exactly 100 chars each → ~50 KB, comfortably over the cap. */
function makeLines(n: number): string[] {
  return Array.from({ length: n }, (_, i) => 'L' + String(i).padStart(4, '0') + 'x'.repeat(95));
}

describe('truncateToolOutput', () => {
  it('returns content unchanged when it already fits the budget', () => {
    const small = 'a\nb\nc';
    expect(truncateToolOutput(small)).toBe(small);
    const atCap = 'x'.repeat(TOOL_RESULT_MAX_CHARS);
    expect(truncateToolOutput(atCap)).toBe(atCap);
  });

  it('keeps WHOLE lines from head and tail and reports the exact hidden range', () => {
    const lines = makeLines(500);
    const content = lines.join('\n'); // ~50,499 chars
    expect(content.length).toBeGreaterThan(TOOL_RESULT_MAX_CHARS);

    const out = truncateToolOutput(content);
    expect(out).not.toBe(content);

    // Head begins at the very first line; tail ends at the very last line.
    expect(out.startsWith(lines[0]!)).toBe(true);
    expect(out.trimEnd().endsWith(lines[499]!)).toBe(true);

    // A middle line is hidden.
    expect(out).not.toContain('L0250');

    // The kept head lines are WHOLE (no mid-line cut): everything before the
    // marker splits back into exactly-100-char lines.
    const headPart = out.split('\n\n... [')[0]!;
    for (const l of headPart.split('\n')) {
      expect(l.length).toBe(100);
    }

    // Actionable marker with concrete line numbers and counts.
    expect(out).toContain('hidden');
    expect(out).toContain('Showing lines 1–');
    expect(out).toContain('of 500');
    // Names the tool's real parameters, so the model can act on the advice.
    expect(out).toContain('start_line/end_line');
  });

  it('falls back to a character slice for a single giant line (no line structure)', () => {
    const giant = 'x'.repeat(TOOL_RESULT_MAX_CHARS + 10_000); // one line, no \n
    const out = truncateToolOutput(giant);
    expect(out).toContain('characters truncated');
    expect(out).not.toContain('Showing lines');
    expect(out.length).toBeLessThan(giant.length);
  });

  it('falls back to a character slice when a few huge lines exhaust the budgets', () => {
    // 3 lines, each larger than the head budget → no whole head line fits.
    const content = [('a'.repeat(25_000)), ('b'.repeat(25_000)), ('c'.repeat(25_000))].join('\n');
    const out = truncateToolOutput(content);
    expect(out).toContain('characters truncated');
  });
});
