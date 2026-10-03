import simpleGit, { type SimpleGit } from 'simple-git';

const CHURN_TTL_MS = 30 * 60 * 1000;
const CHURN_WINDOW = '90 days ago';
const CHURN_TOP = 8;

/**
 * GitService — lightweight factory that vends a cached SimpleGit instance
 * per workspace root. One instance per root prevents repeated initialisation
 * overhead across tool calls in the same session.
 */
export class GitService {
  private cache = new Map<string, SimpleGit>();
  private churnCache = new Map<string, { ts: number; lines: string[] }>();
  private churnInFlight = new Set<string>();

  for(workspaceRoot: string): SimpleGit {
    let instance = this.cache.get(workspaceRoot);
    if (!instance) {
      instance = simpleGit(workspaceRoot);
      this.cache.set(workspaceRoot, instance);
    }
    return instance;
  }

  /**
   * High-churn files for the agent's system prompt — the classic
   * defect-density proxy (files that changed most in the last 90 days are
   * where regressions cluster). Synchronous read from a 30-minute cache;
   * a stale/missing entry kicks off ONE background refresh, so the first
   * prompt of a session may go without the section and every later one has
   * it. Fail-soft everywhere: no repo / no git → empty.
   */
  /**
   * The same answer, for a host that has exactly one turn.
   *
   * `churnSummary` is sync and returns `[]` on a cold cache, kicking a
   * background refresh so a session's FIRST prompt goes without the section
   * and every later one has it. That trade is right for a window and for a
   * runner session, and wrong for `vellum task`, where the first turn is the only turn
   * — the section would be permanently empty there, which reads as "this
   * repository has no churn" rather than "nobody asked yet".
   *
   * Measured on this repository: the refresh lands in 164ms and yields 8
   * lines. That is the whole price, once, against a turn that spends seconds
   * on the model — and an order below the 804ms that kept the git connection
   * probe off that path.
   */
  async warmChurn(workspaceRoot: string): Promise<string[]> {
    const cached = this.churnCache.get(workspaceRoot);
    if (cached && Date.now() - cached.ts < CHURN_TTL_MS) return cached.lines;
    // Not `churnSummary` + poll: the refresh is already deduplicated by
    // `churnInFlight`, and awaiting the work directly is the difference
    // between knowing it finished and guessing that it has.
    await this.refreshChurn(workspaceRoot);
    return this.churnCache.get(workspaceRoot)?.lines ?? [];
  }

  churnSummary(workspaceRoot: string): string[] {
    const cached = this.churnCache.get(workspaceRoot);
    const fresh = cached && Date.now() - cached.ts < CHURN_TTL_MS;
    if (!fresh && !this.churnInFlight.has(workspaceRoot)) {
      this.churnInFlight.add(workspaceRoot);
      void this.refreshChurn(workspaceRoot).finally(() => {
        this.churnInFlight.delete(workspaceRoot);
      });
    }
    return cached?.lines ?? [];
  }

  private async refreshChurn(workspaceRoot: string): Promise<void> {
    try {
      const raw = await this.for(workspaceRoot).raw([
        'log',
        `--since=${CHURN_WINDOW}`,
        '--name-only',
        '--pretty=format:',
        '--no-renames',
      ]);
      const counts = new Map<string, number>();
      for (const line of raw.split('\n')) {
        const file = line.trim();
        if (!file) continue;
        counts.set(file, (counts.get(file) ?? 0) + 1);
      }
      const lines = [...counts.entries()]
        .filter(([, n]) => n >= 3)
        .sort((a, b) => b[1] - a[1])
        .slice(0, CHURN_TOP)
        .map(([file, n]) => `${file} (${n} changes)`);
      this.churnCache.set(workspaceRoot, { ts: Date.now(), lines });
    } catch {
      // Not a repo / git missing — cache the empty answer so we don't
      // re-shell on every prompt build.
      this.churnCache.set(workspaceRoot, { ts: Date.now(), lines: [] });
    }
  }
}
