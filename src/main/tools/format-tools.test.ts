import { describe, it, expect, vi } from 'vitest';
import { formatSelectionTool, lineRangeToOffsets } from './format-tools';
import type { ToolContext } from './types';

function makeCtx(content: string, decision: 'apply' | 'reject' = 'apply') {
  const writeFile = vi.fn(async (_p: string, _c: string) => {});
  const ctx = {
    workspace: {
      readFile: vi.fn(async () => content),
      writeFile,
      resolvePath: (p: string) => `/repo/${p}`,
    },
    requestDiffApproval: vi.fn(async () => ({ decision })),
  } as unknown as ToolContext;
  return { ctx, writeFile };
}

describe('lineRangeToOffsets', () => {
  it('maps a single LF line to its content slice', () => {
    const content = 'aaa\nbbb\nccc\n';
    const { rangeStart, rangeEnd } = lineRangeToOffsets(content, 2, 2);
    expect(content.slice(rangeStart, rangeEnd)).toBe('bbb');
  });

  it('keeps the trailing CR inside the slice for CRLF files', () => {
    const content = 'aaa\r\nbbb\r\nccc\r\n';
    const { rangeStart, rangeEnd } = lineRangeToOffsets(content, 2, 2);
    expect(content.slice(rangeStart, rangeEnd)).toBe('bbb\r');
  });

  it('spans multiple lines inclusively', () => {
    const content = 'aaa\nbbb\nccc\n';
    const { rangeStart, rangeEnd } = lineRangeToOffsets(content, 1, 2);
    expect(content.slice(rangeStart, rangeEnd)).toBe('aaa\nbbb');
  });

  it('normalises a reversed span (start > end)', () => {
    const content = 'aaa\nbbb\nccc\n';
    expect(lineRangeToOffsets(content, 3, 1)).toEqual(lineRangeToOffsets(content, 1, 3));
  });

  it('clamps an end past EOF to the document length', () => {
    const content = 'aaa\nbbb';
    const { rangeEnd } = lineRangeToOffsets(content, 1, 99);
    expect(rangeEnd).toBe(content.length);
  });
});

describe('format_selection (range-limited, full-file parse)', () => {
  it('formats a partial selection that is NOT a standalone statement (the regression)', async () => {
    // Lines 2-3 are object-property fragments; formatting them on their own
    // (the old slice-and-format path) throws a SyntaxError → "Format failed".
    const content = 'const o = {\na:1,\nb:2\n}\n';
    const { ctx, writeFile } = makeCtx(content);
    const result = await formatSelectionTool.execute(
      { path: 'x.ts', startLine: 2, endLine: 3 },
      ctx
    );
    expect(result.isError).toBeFalsy();
    expect(writeFile).toHaveBeenCalledOnce();
    const written = writeFile.mock.calls[0]?.[1] ?? '';
    expect(written).toMatch(/a:\s*1/);
  });

  it('only reformats the range and leaves other lines byte-identical', async () => {
    const content = 'const a=1\nconst b   =   2\nconst c=3\n';
    const { ctx, writeFile } = makeCtx(content);
    const result = await formatSelectionTool.execute(
      { path: 'x.ts', startLine: 2, endLine: 2 },
      ctx
    );
    expect(result.isError).toBeFalsy();
    const written = writeFile.mock.calls[0]?.[1] ?? '';
    // Line 1 was outside the range → untouched (still no spaces / no semicolon).
    expect(written).toContain('const a=1');
    // Line 2 was inside the range → normalised.
    expect(written).not.toContain('const b   =   2');
    expect(written).toMatch(/const b = 2/);
  });

  it('returns "No changes" when the range is already formatted', async () => {
    const content = 'const a = 1;\nconst b = 2;\n';
    const { ctx, writeFile } = makeCtx(content);
    const result = await formatSelectionTool.execute(
      { path: 'x.ts', startLine: 1, endLine: 1 },
      ctx
    );
    expect(result.content).toContain('No changes');
    expect(writeFile).not.toHaveBeenCalled();
  });
});
