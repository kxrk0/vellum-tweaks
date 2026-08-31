import fs from 'node:fs';
import path from 'node:path';

/**
 * ToolMetricsStore — per-workspace tool reliability counters. Every tool
 * execution records (duration, error?) here; the store answers two questions:
 *
 *  1. hints(): adaptive system-prompt lines — "replace_in_file fails 40% of
 *     the time in this workspace; prefer write_to_file". The agent learns
 *     the workspace's actual failure texture instead of rediscovering it
 *     every session.
 *  2. snapshot(): raw rows for the Pulse dashboard — calls, error rate,
 *     duration, and what the tool typically COSTS in context.
 *
 * That last number exists because the harness is input-bound and nothing
 * measured where the input came from. Across 472 audited requests the ratio
 * was 3.6M tokens in to 59k out — 61 to 1 — and almost all of those input
 * tokens arrived as tool results. Tool definitions are measured by
 * `size.test.ts`; this is the other half, and the larger one: what the tools
 * RETURN. It is a measurement, not a budget — nothing is enforced against it;
 * it is here so the next context optimisation is picked from a number instead
 * of from a hunch.
 *
 * Persistence is a single JSON file in userData, keyed by workspace root,
 * flushed on a debounce — losing the last few seconds on a crash is fine,
 * these are statistics.
 */

interface ToolStat {
  calls: number;
  errors: number;
  totalMs: number;
  /** Characters of tool result handed to the model, summed over calls.
   *  Optional on read: files written before this field existed lack it. */
  totalOutChars?: number;
}

/** Rough chars-per-token for mixed prose, code and JSON. Good enough to rank
 *  tools against each other, which is all this number is for. */
const CHARS_PER_TOKEN = 4;

type MetricsFile = Record<string, Record<string, ToolStat>>;

/** A hint needs a real sample size before it may speak. */
export const MIN_CALLS_FOR_HINT = 8;
export const ERROR_RATE_FOR_HINT = 0.3;
const MAX_HINTS = 3;
const FLUSH_DEBOUNCE_MS = 2000;

/**
 * Known safer alternatives — a hint without a way out is noise.
 *
 * Every value here MUST be a tool the model actually has; `tool-metrics.test.ts`
 * checks that against the registry. This map named `multi_edit_file`,
 * `apply_unified_diff` and `delete_lines` long after all three were deleted in
 * the 118→16 cut, so the one hint that fires when a workspace is already going
 * badly sent the model to a tool that does not exist.
 */
export const ALTERNATIVES: Record<string, string> = {
  // When SEARCH blocks keep missing, the way out is to stop matching: read the
  // file and write it whole.
  replace_in_file: 'write_to_file',
  // A literal pattern that keeps finding nothing is usually the wrong question,
  // not the wrong regex — search by meaning instead.
  search_files: 'search_code',
};

export class ToolMetricsStore {
  private data: MetricsFile = {};
  private flushTimer: NodeJS.Timeout | null = null;

  constructor(private readonly filePath: string) {
    try {
      this.data = JSON.parse(fs.readFileSync(filePath, 'utf8')) as MetricsFile;
    } catch {
      this.data = {};
    }
  }

  record(
    workspaceRoot: string | null,
    tool: string,
    durationMs: number,
    isError: boolean,
    outputChars = 0
  ): void {
    const ws = workspaceRoot ?? '<no-workspace>';
    const bucket = (this.data[ws] ??= {});
    const stat = (bucket[tool] ??= { calls: 0, errors: 0, totalMs: 0 });
    stat.calls++;
    if (isError) stat.errors++;
    stat.totalMs += Math.max(0, durationMs);
    stat.totalOutChars = (stat.totalOutChars ?? 0) + Math.max(0, outputChars);
    this.scheduleFlush();
  }

  /** Adaptive prompt lines for this workspace — empty when nothing has earned one. */
  hints(workspaceRoot: string | null): string[] {
    const bucket = this.data[workspaceRoot ?? '<no-workspace>'];
    if (!bucket) return [];
    const out: Array<{ rate: number; line: string }> = [];
    for (const [tool, s] of Object.entries(bucket)) {
      if (s.calls < MIN_CALLS_FOR_HINT) continue;
      const rate = s.errors / s.calls;
      if (rate < ERROR_RATE_FOR_HINT) continue;
      const pct = Math.round(rate * 100);
      const alt = ALTERNATIVES[tool];
      out.push({
        rate,
        line: alt
          ? `\`${tool}\` has failed ${pct}% of its ${s.calls} calls in this workspace — prefer \`${alt}\` here.`
          : `\`${tool}\` has failed ${pct}% of its ${s.calls} calls in this workspace — double-check inputs before calling it.`,
      });
    }
    return out
      .sort((a, b) => b.rate - a.rate)
      .slice(0, MAX_HINTS)
      .map((h) => h.line);
  }

  /** Top rows for the Pulse dashboard, busiest first. */
  snapshot(
    workspaceRoot: string | null,
    limit = 5
  ): Array<{ tool: string; calls: number; errorRate: number; avgMs: number; avgTokens: number }> {
    const bucket = this.data[workspaceRoot ?? '<no-workspace>'];
    if (!bucket) return [];
    return Object.entries(bucket)
      .map(([tool, s]) => ({
        tool,
        calls: s.calls,
        errorRate: s.calls > 0 ? s.errors / s.calls : 0,
        avgMs: s.calls > 0 ? Math.round(s.totalMs / s.calls) : 0,
        avgTokens:
          s.calls > 0 ? Math.round((s.totalOutChars ?? 0) / s.calls / CHARS_PER_TOKEN) : 0,
      }))
      .sort((a, b) => b.calls - a.calls)
      .slice(0, limit);
  }

  private scheduleFlush(): void {
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      try {
        fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
        fs.writeFileSync(this.filePath, JSON.stringify(this.data));
      } catch {
        /* statistics — losing them is fine */
      }
    }, FLUSH_DEBOUNCE_MS);
    // Don't hold the process open for a metrics flush.
    this.flushTimer.unref?.();
  }
}
