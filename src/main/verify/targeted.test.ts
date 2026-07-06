import { describe, it, expect } from 'vitest';
import { findTargetedTests, isTestFile, MAX_TARGETED_TESTS } from './targeted';

const noDeps = { dependents: () => [], fileExists: () => false };

describe('isTestFile', () => {
  it.each([
    ['src/a.test.ts', true],
    ['src/a.spec.tsx', true],
    ['src/a.test.mjs', true],
    ['src/a.ts', false],
    ['src/testdata.ts', false],
    ['src/attest.ts', false],
  ])('%s → %s', (p, want) => {
    expect(isTestFile(p)).toBe(want);
  });
});

describe('findTargetedTests', () => {
  it('a touched test file runs itself', () => {
    expect(findTargetedTests(['src/a.test.ts'], noDeps)).toEqual(['src/a.test.ts']);
  });

  it('finds sibling tests by convention when they exist', () => {
    const deps = { dependents: () => [], fileExists: (p: string) => p === 'src/a.test.ts' };
    expect(findTargetedTests(['src/a.ts'], deps)).toEqual(['src/a.test.ts']);
  });

  it('pulls test files from dependency-graph importers', () => {
    const deps = {
      dependents: (p: string) => (p === 'src/core.ts' ? ['src/other.ts', 'src/core.integration.test.ts'] : []),
      fileExists: () => false,
    };
    expect(findTargetedTests(['src/core.ts'], deps)).toEqual(['src/core.integration.test.ts']);
  });

  it('dedupes across sources and normalises backslashes', () => {
    const deps = {
      dependents: () => ['src\\a.test.ts'],
      fileExists: (p: string) => p === 'src/a.test.ts',
    };
    expect(findTargetedTests(['src\\a.ts'], deps)).toEqual(['src/a.test.ts']);
  });

  it('caps the result set', () => {
    const many = Array.from({ length: 40 }, (_, i) => `src/t${i}.test.ts`);
    expect(findTargetedTests(many, noDeps)).toHaveLength(MAX_TARGETED_TESTS);
  });

  it('returns empty when nothing maps', () => {
    expect(findTargetedTests(['src/a.ts', 'README.md'], noDeps)).toEqual([]);
  });
});
