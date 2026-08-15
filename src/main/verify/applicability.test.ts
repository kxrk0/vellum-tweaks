import { describe, it, expect } from 'vitest';
import { stageApplies, applicableStages } from './applicability';

const facts = (over: Partial<Parameters<typeof stageApplies>[1]> = {}) => ({
  hasTsConfig: false,
  hasEslintConfig: false,
  hasTestScript: false,
  touched: ['src/a.ts'],
  ...over,
});

describe('stageApplies', () => {
  it('does not typecheck a project with no tsconfig', () => {
    // The reported case: a Python file written in a plain folder produced a
    // red tsc chip and a fix-it message about TypeScript.
    expect(stageApplies('typecheck', facts({ touched: ['yilan_oyunu.py'] }))).toBe(false);
    expect(stageApplies('typecheck', facts({ hasTsConfig: true, touched: ['yilan_oyunu.py'] }))).toBe(false);
  });

  it('typechecks when the project has TypeScript and the turn touched it', () => {
    expect(stageApplies('typecheck', facts({ hasTsConfig: true }))).toBe(true);
  });

  it('lints only JS/TS files in a project with an ESLint config', () => {
    expect(stageApplies('lint', facts({ hasEslintConfig: true }))).toBe(true);
    expect(stageApplies('lint', facts({ hasEslintConfig: true, touched: ['a.py'] }))).toBe(false);
    expect(stageApplies('lint', facts({ touched: ['a.ts'] }))).toBe(false);
  });

  it('runs tests only when package.json declares one', () => {
    expect(stageApplies('tests', facts({ hasTestScript: true }))).toBe(true);
    expect(stageApplies('tests', facts())).toBe(false);
  });

  it('never runs anything when the turn wrote nothing', () => {
    for (const stage of ['typecheck', 'lint', 'tests', 'custom'] as const) {
      expect(stageApplies(stage, facts({ hasTsConfig: true, hasEslintConfig: true, hasTestScript: true, touched: [] }))).toBe(false);
    }
  });

  it('leaves a user-configured custom command alone', () => {
    expect(stageApplies('custom', facts())).toBe(true);
  });
});

describe('applicableStages', () => {
  it('filters a configured list down to what fits the workspace', () => {
    const out = applicableStages(['typecheck', 'lint', 'tests'], facts({ hasTsConfig: true }));
    expect(out).toEqual(['typecheck']);
  });
});
