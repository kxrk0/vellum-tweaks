import { describe, it, expect } from 'vitest';
import { parseGroups, diffFileList, capDiffForGrouping } from './intent-grouper';

const FILES = ['src/a.ts', 'src/b.ts', 'src/c.ts'];

function group(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    thesis: 'Add error handling to the upload path',
    kind: 'fix',
    files: ['src/a.ts'],
    loadBearing: true,
    confidence: 'high',
    ...overrides,
  };
}

describe('parseGroups', () => {
  it('parses valid model output and preserves fields', () => {
    const raw = JSON.stringify({ groups: [group(), group({ thesis: 'Update tests', kind: 'test', files: ['src/b.ts', 'src/c.ts'], loadBearing: false })] });
    const out = parseGroups(raw, FILES);
    expect(out).not.toBeNull();
    expect(out).toHaveLength(2);
    expect(out![0]!.loadBearing).toBe(true);
    expect(out![0]!.kind).toBe('fix');
  });

  it('strips markdown fences before parsing', () => {
    const raw = '```json\n' + JSON.stringify({ groups: [group({ files: FILES })] }) + '\n```';
    const out = parseGroups(raw, FILES);
    expect(out).not.toBeNull();
    expect(out![0]!.files).toEqual(FILES);
  });

  it('drops hallucinated paths and adds a catch-all for missed files', () => {
    const raw = JSON.stringify({ groups: [group({ files: ['src/a.ts', 'src/GHOST.ts'] })] });
    const out = parseGroups(raw, FILES);
    expect(out).not.toBeNull();
    const all = out!.flatMap((g) => g.files).sort();
    expect(all).toEqual([...FILES].sort());
    const catchAll = out!.find((g) => g.thesis === 'Other changes');
    expect(catchAll).toBeDefined();
    expect(catchAll!.files.sort()).toEqual(['src/b.ts', 'src/c.ts']);
  });

  it('deduplicates a file claimed by two groups (first claim wins)', () => {
    const raw = JSON.stringify({
      groups: [group({ files: ['src/a.ts'] }), group({ thesis: 'Second', files: ['src/a.ts', 'src/b.ts'] })],
    });
    const out = parseGroups(raw, FILES);
    expect(out).not.toBeNull();
    const counts = new Map<string, number>();
    for (const g of out!) for (const f of g.files) counts.set(f, (counts.get(f) ?? 0) + 1);
    expect(Math.max(...counts.values())).toBe(1);
  });

  it('normalises unknown kind and confidence instead of rejecting', () => {
    const raw = JSON.stringify({ groups: [group({ kind: 'banana', confidence: 'certain', files: FILES })] });
    const out = parseGroups(raw, FILES);
    expect(out).not.toBeNull();
    expect(out![0]!.kind).toBe('chore');
    expect(out![0]!.confidence).toBe('low');
  });

  it('sorts load-bearing groups first, low confidence before high within a tier', () => {
    const raw = JSON.stringify({
      groups: [
        group({ thesis: 'Cosmetic', loadBearing: false, confidence: 'high', files: ['src/a.ts'] }),
        group({ thesis: 'Risky core', loadBearing: true, confidence: 'low', files: ['src/b.ts'] }),
        group({ thesis: 'Safe core', loadBearing: true, confidence: 'high', files: ['src/c.ts'] }),
      ],
    });
    const out = parseGroups(raw, FILES);
    expect(out!.map((g) => g.thesis)).toEqual(['Risky core', 'Safe core', 'Cosmetic']);
  });

  it.each([
    ['not json at all', 'the diff adds error handling'],
    ['empty groups', '{"groups":[]}'],
    ['missing thesis', '{"groups":[{"kind":"fix","files":["src/a.ts"]}]}'],
    ['only hallucinated files', '{"groups":[{"thesis":"x","kind":"fix","files":["nope.ts"]}]}'],
  ])('returns null for unusable output: %s', (_name, raw) => {
    expect(parseGroups(raw, FILES)).toBeNull();
  });
});

describe('diffFileList', () => {
  it('extracts b-side paths from diff headers', () => {
    const diff = [
      'diff --git a/src/a.ts b/src/a.ts',
      'index 111..222 100644',
      '--- a/src/a.ts',
      '+++ b/src/a.ts',
      '@@ -1 +1 @@',
      '-old',
      '+new',
      'diff --git a/old name.ts b/new/dir/b.ts',
      '@@ -0,0 +1 @@',
      '+hi',
    ].join('\n');
    expect(diffFileList(diff)).toEqual(['src/a.ts', 'new/dir/b.ts']);
  });
});

describe('capDiffForGrouping', () => {
  it('passes small diffs through untouched', () => {
    const { text, truncated } = capDiffForGrouping('small diff');
    expect(text).toBe('small diff');
    expect(truncated).toBe(false);
  });

  it('truncates the middle of oversized diffs and flags it', () => {
    const big = 'x'.repeat(40 * 1024);
    const { text, truncated } = capDiffForGrouping(big);
    expect(truncated).toBe(true);
    expect(text).toContain('[...truncated middle...]');
    expect(Buffer.byteLength(text, 'utf8')).toBeLessThan(40 * 1024);
  });
});
