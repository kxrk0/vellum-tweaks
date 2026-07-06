/**
 * Targeted test discovery — maps the files an agent turn TOUCHED to the
 * test files worth running, so end-of-turn auto-verify can execute a
 * seconds-long relevant slice instead of the whole suite (or, before this,
 * nothing at all — typecheck was the only auto stage, so a behavioural
 * regression sailed through with a green chip).
 *
 * Sources, cheapest first:
 *   1. a touched file that IS a test runs itself
 *   2. sibling tests by naming convention (foo.ts → foo.test.ts / foo.spec.ts)
 *   3. dependency-graph importers of the touched file that are tests
 */

export const TEST_FILE_RE = /\.(test|spec)\.[cm]?[jt]sx?$/;

/** Hard cap — a hub file with 40 importing tests must not eat the turn. */
export const MAX_TARGETED_TESTS = 12;

export interface TargetedTestDeps {
  /** Transitive importers of a repo-relative path (dependency graph). */
  dependents(relPath: string): string[];
  /** Existence check for candidate sibling test paths (repo-relative). */
  fileExists(relPath: string): boolean;
}

export function isTestFile(relPath: string): boolean {
  return TEST_FILE_RE.test(relPath);
}

function siblingCandidates(relPath: string): string[] {
  const m = /^(.*)\.([cm]?[jt]sx?)$/.exec(relPath);
  if (!m || !m[1] || !m[2]) return [];
  return [`${m[1]}.test.${m[2]}`, `${m[1]}.spec.${m[2]}`];
}

export function findTargetedTests(touched: string[], deps: TargetedTestDeps): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (p: string): boolean => {
    if (seen.has(p)) return true;
    if (out.length >= MAX_TARGETED_TESTS) return false;
    seen.add(p);
    out.push(p);
    return true;
  };

  const norm = touched.map((p) => p.replace(/\\/g, '/'));

  // 1 + 2 first — direct signal beats graph inference for the cap budget.
  for (const p of norm) {
    if (isTestFile(p)) {
      if (!add(p)) return out;
      continue;
    }
    for (const sib of siblingCandidates(p)) {
      if (deps.fileExists(sib) && !add(sib)) return out;
    }
  }

  // 3: importers that are tests.
  for (const p of norm) {
    if (isTestFile(p)) continue;
    for (const importer of deps.dependents(p)) {
      const imp = importer.replace(/\\/g, '/');
      if (isTestFile(imp) && !add(imp)) return out;
    }
  }

  return out;
}
