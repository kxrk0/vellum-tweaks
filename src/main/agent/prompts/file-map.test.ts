import { describe, expect, it } from 'vitest';
import { buildFileMap } from './file-map';

describe('buildFileMap', () => {
  it('returns empty string for no files', () => {
    expect(buildFileMap([])).toBe('');
  });

  it('lists root files on a ./ line', () => {
    const map = buildFileMap(['package.json', 'README.md']);
    expect(map).toContain('./ — package.json, README.md');
  });

  it('summarises a directory with subdir counts and file samples', () => {
    const map = buildFileMap([
      'src/index.ts',
      'src/util.ts',
      'src/lib/a.ts',
      'src/lib/b.ts',
      'src/lib/c.ts',
    ]);
    expect(map).toContain('src/ — 5 files:');
    expect(map).toContain('lib/ (3)');
    expect(map).toContain('index.ts');
  });

  it('sorts directories by size, biggest first', () => {
    const paths = [
      'small/one.ts',
      ...Array.from({ length: 10 }, (_, i) => `big/f${i}.ts`),
    ];
    const map = buildFileMap(paths);
    const bigIdx = map.indexOf('big/');
    const smallIdx = map.indexOf('small/');
    expect(bigIdx).toBeGreaterThanOrEqual(0);
    expect(bigIdx).toBeLessThan(smallIdx);
  });

  it('caps output lines and notes the overflow', () => {
    const paths: string[] = [];
    for (let d = 0; d < 60; d++) paths.push(`dir${d}/file.ts`);
    const map = buildFileMap(paths);
    expect(map.split('\n').length).toBeLessThanOrEqual(42);
    expect(map).toMatch(/\+\d+ more directories/);
  });

  it('normalises backslash paths', () => {
    const map = buildFileMap(['src\\main\\index.ts']);
    expect(map).toContain('src/ — 1 files: main/ (1)');
  });
});
