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

/** Filter a stage list down to the ones worth running here. */
export function applicableStages(
  stages: readonly VerifyStage[],
  facts: ApplicabilityFacts
): VerifyStage[] {
  return stages.filter((s) => stageApplies(s, facts));
}
