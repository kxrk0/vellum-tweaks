import { describe, it, expect } from 'vitest';
import { renderUnifiedDiff } from './diff-render';

describe('renderUnifiedDiff', () => {
  it('returns context rows when there are no changes', () => {
    const rows = renderUnifiedDiff('a\nb\nc', 'a\nb\nc');
    expect(rows.every((r) => r.color === 'gray')).toBe(true);
    expect(rows.map((r) => r.text.trim())).toEqual(['a', 'b', 'c']);
  });

  it('shows minus + plus rows for a single-line change', () => {
    const rows = renderUnifiedDiff('a\nb\nc', 'a\nX\nc');
    const minuses = rows.filter((r) => r.color === 'red');
    const pluses = rows.filter((r) => r.color === 'green');
    expect(minuses.length).toBe(1);
    expect(pluses.length).toBe(1);
    expect(minuses[0]!.text).toContain('b');
    expect(pluses[0]!.text).toContain('X');
  });

  it('collapses long unchanged runs into a `…` divider', () => {
    const a = Array.from({ length: 30 }, (_, i) => `line${i}`).join('\n');
    const rows = renderUnifiedDiff(a, a + '\nadded');
    const collapseRow = rows.find((r) => r.text.trim() === '…');
    expect(collapseRow).toBeDefined();
    expect(rows.length).toBeLessThan(40);
  });

  it('treats an empty current as pure additions', () => {
    const rows = renderUnifiedDiff('', 'x\ny');
    expect(rows.every((r) => r.color === 'green')).toBe(true);
    expect(rows.map((r) => r.text.trim())).toEqual(['+ x', '+ y']);
  });

  it('treats an empty proposed as pure deletions', () => {
    const rows = renderUnifiedDiff('x\ny', '');
    expect(rows.every((r) => r.color === 'red')).toBe(true);
  });
});
