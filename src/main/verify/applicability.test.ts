import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fsp from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { stageApplies, applicableStages, readApplicabilityFacts } from './applicability';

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

/**
 * The facts half. This module was written, tested and then called by nothing,
 * so the auto-check went on running its stages unconditionally and a folder
 * with one index.html was told its typecheck failed (reported 2026-09-17).
 * These cover the shapes that actually reach it.
 */
describe('readApplicabilityFacts', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'vlm-applic-'));
  });
  afterEach(async () => {
    await fsp.rm(dir, { recursive: true, force: true });
  });

  const write = (name: string, body = '{}'): Promise<void> =>
    fsp.writeFile(path.join(dir, name), body, 'utf-8');

  it('a static page folder claims nothing — the shape that caused this', async () => {
    await write('index.html', '<!doctype html>');
    const f = await readApplicabilityFacts(dir, ['index.html']);
    expect(f).toEqual({
      hasTsConfig: false,
      hasEslintConfig: false,
      hasTestScript: false,
      touched: ['index.html'],
    });
    // And therefore nothing runs, rather than tsc failing on a missing project.
    expect(applicableStages(['typecheck', 'lint', 'tests'], f)).toEqual([]);
  });

  it('finds a tsconfig, an eslint config and a test script', async () => {
    await write('tsconfig.json');
    await write('.eslintrc.json');
    await write('package.json', JSON.stringify({ scripts: { test: 'vitest run' } }));
    const f = await readApplicabilityFacts(dir, ['src/a.ts']);
    expect(f.hasTsConfig).toBe(true);
    expect(f.hasEslintConfig).toBe(true);
    expect(f.hasTestScript).toBe(true);
  });

  it('reads eslintConfig out of package.json, the way file-ops does', async () => {
    await write('package.json', JSON.stringify({ eslintConfig: { root: true } }));
    const f = await readApplicabilityFacts(dir, ['a.js']);
    expect(f.hasEslintConfig).toBe(true);
    expect(f.hasTestScript).toBe(false);
  });

  it('an unreadable package.json claims nothing instead of throwing', async () => {
    await write('package.json', '{ this is not json');
    const f = await readApplicabilityFacts(dir, ['a.ts']);
    expect(f.hasTestScript).toBe(false);
    expect(f.hasEslintConfig).toBe(false);
  });

  it('no workspace at all is not a workspace with a broken build', async () => {
    const f = await readApplicabilityFacts(null, ['a.ts']);
    expect(applicableStages(['typecheck', 'lint', 'tests'], f)).toEqual([]);
  });
});
