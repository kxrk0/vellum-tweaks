import type { GitService } from '../git/service';

/**
 * The one repository fact the brain needs that nothing else already hands out
 * in the shape it wants.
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
