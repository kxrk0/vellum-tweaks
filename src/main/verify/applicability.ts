import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type { VerifyStage } from '@shared/types';

/**
 * Whether a verification stage means anything in THIS workspace.
 *
 * End-of-turn auto-verify ran its configured stages unconditionally. Write a
 * Python file in a folder with no tsconfig and the agent was told "[auto-verify]
 * The typecheck failed after your edits — fix these before finishing", so it
 * spent a whole turn explaining that TypeScript is not involved. The check was
 * not just useless, it was actively misleading: a red ✕ tsc chip on a correct
 * change.
 *
 * A stage runs only when the project is set up for it AND the turn actually
 * touched files it applies to. Everything here is pure — the caller supplies
 * the two facts (does this config file exist, what did the turn touch).
 */

const TS_LIKE = /\.(ts|tsx|mts|cts)$/i;
const JS_LIKE = /\.(js|jsx|mjs|cjs)$/i;

export interface ApplicabilityFacts {
  /** Does the workspace declare TypeScript (tsconfig.json)? */
  hasTsConfig: boolean;
  /** Does it have an ESLint config? */
  hasEslintConfig: boolean;
  /** Does package.json declare a `test` script? */
  hasTestScript: boolean;
  /** Repo-relative paths the turn wrote. Empty = nothing to check. */
  touched: readonly string[];
}

export function stageApplies(stage: VerifyStage, facts: ApplicabilityFacts): boolean {
  // Nothing was written — there is nothing for any stage to verify.
  if (facts.touched.length === 0) return false;

  switch (stage) {
    case 'typecheck':
      // TypeScript's checker has nothing to say about a Python file, and
      // without a tsconfig `tsc --noEmit` fails on the project, not the edit.
      return facts.hasTsConfig && facts.touched.some((p) => TS_LIKE.test(p));
    case 'lint':
      return (
        facts.hasEslintConfig &&
        facts.touched.some((p) => TS_LIKE.test(p) || JS_LIKE.test(p))
      );
    case 'tests':
      return facts.hasTestScript;
    case 'custom':
      // A user-configured command is their call — they know why it is there.
      return true;
    default:
      return false;
  }
}

const ESLINT_CONFIGS = [
  'eslint.config.js', 'eslint.config.mjs', 'eslint.config.cjs', 'eslint.config.ts',
  '.eslintrc.js', '.eslintrc.cjs', '.eslintrc.json', '.eslintrc.yaml', '.eslintrc.yml', '.eslintrc',
];

const TS_CONFIGS = ['tsconfig.json', 'tsconfig.base.json', 'jsconfig.json'];

async function exists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

/**
 * Read the facts off disk. Separate from the decision above on purpose — that
 * one is pure and unit-tested, this one touches a filesystem.
 *
 * Fail-soft everywhere: a workspace we cannot read is a workspace we make no
 * claims about, and "false" here means "do not run the stage", which is the
 * safe direction. An unreadable package.json must not become a typecheck
 * failure attributed to the model's last edit.
 */
export async function readApplicabilityFacts(
  root: string | null,
  touched: readonly string[]
): Promise<ApplicabilityFacts> {
  if (!root) return { hasTsConfig: false, hasEslintConfig: false, hasTestScript: false, touched };

  const [tsHits, eslintHits] = await Promise.all([
    Promise.all(TS_CONFIGS.map((n) => exists(path.join(root, n)))),
    Promise.all(ESLINT_CONFIGS.map((n) => exists(path.join(root, n)))),
  ]);

  let hasTestScript = false;
  let hasEslintInPkg = false;
  try {
    const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf-8')) as {
      scripts?: Record<string, unknown>;
      eslintConfig?: unknown;
    };
    hasTestScript = typeof pkg.scripts?.['test'] === 'string';
    hasEslintInPkg = !!pkg.eslintConfig;
  } catch {
    /* no package.json, or unreadable — neither claim can be made */
  }

  return {
    hasTsConfig: tsHits.some(Boolean),
    hasEslintConfig: eslintHits.some(Boolean) || hasEslintInPkg,
    hasTestScript,
    touched,
  };
}

/**
 * A Node project whose dependencies are not installed: `npx tsc` there fails
 * on the missing package (or stops to offer an install), not on the code, so
 * no stage is run and no verdict is claimed. A fleet worktree is the usual
 * case — it has no node_modules unless env.yaml setup installs them.
 */
export async function missingDependencies(root: string): Promise<boolean> {
  return (await exists(path.join(root, 'package.json'))) && !(await exists(path.join(root, 'node_modules')));
}

/** Filter a stage list down to the ones worth running here. */
export function applicableStages(
  stages: readonly VerifyStage[],
  facts: ApplicabilityFacts
): VerifyStage[] {
  return stages.filter((s) => stageApplies(s, facts));
}
