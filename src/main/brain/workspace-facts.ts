import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type { GitService } from '../git/service';

/**
 * The two repository facts the brain needs that nothing else already hands
 * out in the shape it wants.
 *
 * GitService.churnSummary exists and feeds the prompt, but it returns eight
 * pre-formatted lines from a 90-day window behind a 30-minute cache — right
 * for a per-turn hint, wrong for a build that ranks every file it can see.
 * This asks git the same question over a longer window and returns the
 * counts, which the survey and the target picker both need as numbers.
 */

/** A year, because a brain is built rarely and wants the shape of the year. */
const CHURN_WINDOW = '1.year';

export async function brainChurn(git: GitService, root: string | null): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  if (!root) return counts;
  try {
    const raw = await git.for(root).raw([
      'log',
      `--since=${CHURN_WINDOW}`,
      '--name-only',
      '--pretty=format:',
      '--no-renames',
    ]);
    for (const line of raw.split('\n')) {
      const file = line.trim();
      if (!file) continue;
      counts.set(file, (counts.get(file) ?? 0) + 1);
    }
  } catch {
    // No repository, or no history — the deterministic sections say so
    // rather than inventing a ranking.
  }
  return counts;
}

/** Which lock file is present decides how the project is actually run. */
const LOCKFILES: Array<[string, string]> = [
  ['pnpm-lock.yaml', 'pnpm'],
  ['yarn.lock', 'yarn'],
  ['bun.lockb', 'bun'],
  ['package-lock.json', 'npm'],
];

export async function readManifest(
  root: string | null
): Promise<{ scripts: Record<string, string>; packageManager: string }> {
  if (!root) return { scripts: {}, packageManager: 'npm' };

  let packageManager = 'npm';
  for (const [lockfile, manager] of LOCKFILES) {
    try {
      await fs.access(path.join(root, lockfile));
      packageManager = manager;
      break;
    } catch {
      // Not this one.
    }
  }

  try {
    const raw = await fs.readFile(path.join(root, 'package.json'), 'utf-8');
    const parsed: unknown = JSON.parse(raw);
    const scripts =
      parsed && typeof parsed === 'object' && 'scripts' in parsed
        ? (parsed as { scripts?: unknown }).scripts
        : undefined;
    if (!scripts || typeof scripts !== 'object') return { scripts: {}, packageManager };
    const out: Record<string, string> = {};
    for (const [name, command] of Object.entries(scripts as Record<string, unknown>)) {
      if (typeof command === 'string') out[name] = command;
    }
    return { scripts: out, packageManager };
  } catch {
    // Not a JS project, or an unreadable manifest. The commands section says
    // it found none, which is true and is not an error.
    return { scripts: {}, packageManager };
  }
}
