import { describe, it, expect } from 'vitest';
import { splitDiffByFile, diffForFiles, statsForFiles } from './diff-split';

const DIFF = [
  'diff --git a/src/a.ts b/src/a.ts',
  'index 111..222 100644',
  '--- a/src/a.ts',
  '+++ b/src/a.ts',
  '@@ -1,2 +1,2 @@',
  '-old line',
  '+new line',
  ' context',
  'diff --git a/src/b.ts b/src/b.ts',
  'new file mode 100644',
  '--- /dev/null',
  '+++ b/src/b.ts',
  '@@ -0,0 +1,2 @@',
  '+hello',
  '+world',
].join('\n');

describe('splitDiffByFile', () => {
  it('splits into per-file blocks keyed by b-side path', () => {
    const blocks = splitDiffByFile(DIFF);
    expect([...blocks.keys()]).toEqual(['src/a.ts', 'src/b.ts']);
    expect(blocks.get('src/a.ts')!.text).toContain('@@ -1,2 +1,2 @@');
    expect(blocks.get('src/b.ts')!.text).toContain('new file mode');
  });

  it('counts adds/removes excluding +++/--- headers', () => {
    const blocks = splitDiffByFile(DIFF);
    expect(blocks.get('src/a.ts')).toMatchObject({ added: 1, removed: 1 });
    expect(blocks.get('src/b.ts')).toMatchObject({ added: 2, removed: 0 });
  });

  it('returns an empty map for a clean tree', () => {
    expect(splitDiffByFile('  \n')).toEqual(new Map());
  });
});

describe('diffForFiles / statsForFiles', () => {
  it('joins requested blocks in order and skips unknown paths', () => {
    const blocks = splitDiffByFile(DIFF);
    const joined = diffForFiles(blocks, ['src/b.ts', 'ghost.ts', 'src/a.ts']);
    expect(joined.indexOf('b/src/b.ts')).toBeLessThan(joined.indexOf('b/src/a.ts'));
    expect(joined).not.toContain('ghost');
  });

  it('sums stats over the group', () => {
    const blocks = splitDiffByFile(DIFF);
    expect(statsForFiles(blocks, ['src/a.ts', 'src/b.ts'])).toEqual({ added: 3, removed: 1 });
  });
});
