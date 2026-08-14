import { describe, it, expect } from 'vitest';
import { touchedPathsFromInput, repoRelative } from './touched-paths';

const ROOT = 'C:/work/repo';
const resolve = (raw: string): string | null =>
  repoRelative(ROOT, raw.startsWith('C:/') ? raw : `${ROOT}/${raw}`);

describe('repoRelative', () => {
  it('strips the root and normalises separators', () => {
    expect(repoRelative('C:\\work\\repo', 'C:\\work\\repo\\src\\a.ts')).toBe('src/a.ts');
    expect(repoRelative(ROOT, `${ROOT}/src/a.ts`)).toBe('src/a.ts');
  });

  it('refuses paths outside the workspace and empty results', () => {
    expect(repoRelative(ROOT, 'C:/other/a.ts')).toBeNull();
    expect(repoRelative(ROOT, ROOT)).toBeNull();
    expect(repoRelative(null, 'C:/work/repo/a.ts')).toBeNull();
  });

  it('does not treat a sibling directory as inside the root', () => {
    expect(repoRelative(ROOT, 'C:/work/repo-extra/a.ts')).toBeNull();
  });
});

describe('touchedPathsFromInput', () => {
  it('takes the common path argument', () => {
    expect(touchedPathsFromInput({ path: 'src/a.ts', content: 'x' }, resolve)).toEqual(['src/a.ts']);
  });

  it('takes destination keys used by move/copy tools', () => {
    expect(touchedPathsFromInput({ path: 'src/a.ts', to: 'src/b.ts' }, resolve)).toEqual([
      'src/a.ts',
      'src/b.ts'
    ]);
  });

  it('ignores non-string, blank and unresolvable paths', () => {
    expect(touchedPathsFromInput({ path: 42, to: '   ' }, resolve)).toEqual([]);
    expect(touchedPathsFromInput({ path: 'C:/elsewhere/a.ts' }, resolve)).toEqual([]);
  });

  it('deduplicates when two keys name the same file', () => {
    expect(touchedPathsFromInput({ path: 'src/a.ts', target: 'src/a.ts' }, resolve)).toEqual([
      'src/a.ts'
    ]);
  });
});
