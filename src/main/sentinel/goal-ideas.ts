import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type { SentinelGoalIdea } from '@shared/types';

/**
 * Goals a person could give this repository, drawn from what it plainly is —
 * no model call. A goal is the hardest thing the sentinel asks for, and the
 * person it is for may not know what to ask; three honest starting points
 * beat an empty box. Each idea names only what the repository shows: a test
 * goal needs a test script, a type goal a tsconfig, a lint goal a lint script.
 */

export interface RepoFacts {
  testScript: boolean;
  lintScript: boolean;
  typescript: boolean;
  /** README length in characters; 0 when there is none. */
  readmeChars: number;
}

/** A README shorter than this does not yet say how to install, run and test. */
export const THIN_README_CHARS = 600;
export const MAX_GOAL_IDEAS = 3;

export function goalIdeas(facts: RepoFacts): SentinelGoalIdea[] {
  const ideas: SentinelGoalIdea[] = [];
  if (facts.testScript) ideas.push('tests');
  if (facts.typescript) ideas.push('types');
  if (facts.readmeChars < THIN_README_CHARS) ideas.push('readme');
  if (facts.lintScript) ideas.push('lint');
  return ideas.slice(0, MAX_GOAL_IDEAS);
}

async function readText(file: string): Promise<string | null> {
  try {
    return await fs.readFile(file, 'utf8');
  } catch {
    return null;
  }
}

export async function repoFacts(root: string): Promise<RepoFacts> {
  let scripts: Record<string, unknown> = {};
  const pkg = await readText(path.join(root, 'package.json'));
  if (pkg) {
    try {
      const parsed = JSON.parse(pkg) as { scripts?: unknown };
      if (parsed.scripts && typeof parsed.scripts === 'object') scripts = parsed.scripts as Record<string, unknown>;
    } catch {
      // A package.json that does not parse names no scripts.
    }
  }
  const readme = (await readText(path.join(root, 'README.md'))) ?? (await readText(path.join(root, 'readme.md'))) ?? '';
  return {
    testScript: typeof scripts.test === 'string' && !/no test specified/.test(scripts.test),
    lintScript: typeof scripts.lint === 'string',
    typescript: (await readText(path.join(root, 'tsconfig.json'))) !== null,
    readmeChars: readme.trim().length,
  };
}
