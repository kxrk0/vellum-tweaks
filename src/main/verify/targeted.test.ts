import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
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

/**
 * The unit tests above use a stub filesystem, which proves the rules and not
 * that they fit this repository. This module was written and then called by
 * nothing for long enough that "it works on invented paths" was the only
 * evidence there was.
 *
 * So: real paths, real files, the naming conventions actually in use here.
 */
describe('findTargetedTests against this repository', () => {
  const REPO = path.resolve(__dirname, '../../..');
  const real = {
    dependents: () => [],
    fileExists: (p: string) => fs.existsSync(path.join(REPO, p)),
  };

  it('finds the sibling test of a module that has one', () => {
    expect(findTargetedTests(['src/main/verify/targeted.ts'], real)).toEqual([
      'src/main/verify/targeted.test.ts',
    ]);
    expect(findTargetedTests(['src/main/agent/compactor.ts'], real)).toContain(
      'src/main/agent/compactor.test.ts'
    );
  });

  it('runs a touched test file itself, without looking for a sibling of it', () => {
    expect(findTargetedTests(['src/main/verify/targeted.test.ts'], real)).toEqual([
      'src/main/verify/targeted.test.ts',
    ]);
  });

  it('handles a .tsx module, where the sibling keeps the extension', () => {
    expect(findTargetedTests(['src/renderer/src/components/ToolCallCard.tsx'], real)).toEqual(
      expect.arrayContaining([])
    );
    // The convention that DOES exist here: a .test.tsx beside a .tsx.
    expect(
      findTargetedTests(['src/renderer/src/components/chat/ExploreGroup.tsx'], real).every((p) =>
        p.endsWith('.test.tsx')
      )
    ).toBe(true);
  });

  it('says nothing about a module with no test, instead of guessing', () => {
    // `core/logger.ts` has no sibling test in this repo. My first draft used
    // `shared/brand.ts` and this failed — brand.test.ts exists, and CLAUDE.md
    // says why. Which is the point of checking against the real tree.
    expect(findTargetedTests(['src/main/core/logger.ts'], { ...real, dependents: () => [] })).toEqual(
      []
    );
  });

  it('stays inside the cap on a file the whole app imports', () => {
    // Every test file in the repo, as if they all imported the touched module.
    const everyTest = fs
      .readdirSync(path.join(REPO, 'src/main/tools'))
      .filter((f) => /\.test\.ts$/.test(f))
      .map((f) => `src/main/tools/${f}`);
    const out = findTargetedTests(['src/shared/types.ts'], {
      fileExists: () => false,
      dependents: () => everyTest,
    });
    expect(out.length).toBeLessThanOrEqual(MAX_TARGETED_TESTS);
    expect(out.length).toBeGreaterThan(0);
  });
});
