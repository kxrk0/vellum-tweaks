/**
 * PulseAggregator — coalesces signals from spend / audit / git / watcher /
 * background-agent / chat into a single PulseSnapshot, served on demand to
 * the renderer over IPC.Pulse.Changed, debounced to 250ms.
 */

import type { BrowserWindow } from 'electron';
import type {
  PulseSnapshot,
  PulseSession,
  PulseSpend,
  PulseGit,
  PulseLsp,
  PulseAudit,
  PulseWatcherEntry,
  PulseAgentEntry,
  PulseActivityBucket,
} from '../../shared/types';
import type { SpendManager } from '../spend/spend-manager';
import type { LLMAuditLog } from '../privacy/llm-audit-log';
import { summarizeCrashes, type CrashReport } from '../crash/crash-reporter';
import type { GitStatusPoller } from '../git/status-poller';
import type { GitService } from '../git/service';
import type { BackgroundManager } from '../background/manager';
import type { WorkspaceService } from '../workspace/service';
import { logger } from '../core/logger';
import { countDiagnostics } from './lsp-counts';
import type { DiagnosticsAnswer } from '../ipc/problems-mention';

// ── ring-buffer size for watcher events ──────────────────────────────────────
const WATCHER_RING_SIZE = 10;

// ── tool-call ring buffer ─────────────────────────────────────────────────────
const TOOL_RING_SIZE = 1000;

// Tool name → audit category mapping.
const TOOL_READ_SET = new Set([
  'read_file',
  'list_files',
  'search_files',
  'get_diagnostics',
]);
const TOOL_WRITE_SET = new Set(['write_to_file', 'compose_changes']);
const TOOL_EDIT_SET = new Set(['replace_in_file']);

// ── activity-buckets params ───────────────────────────────────────────────────
const ACTIVITY_BUCKET_COUNT = 12;
const ACTIVITY_BUCKET_MS = 5 * 60 * 1000; // 5 minutes

// (Removed) background-agent fallback polling — BackgroundManager now
// exposes onChange(), so we subscribe instead and fire instantaneous
// snapshot rebuilds when tasks transition states.

// ── snapshot result cache TTL ─────────────────────────────────────────────────
// getSnapshot() is invoke-able from the renderer at any time. Within the TTL
// the same memoized snapshot is returned, sparing 3 audit-log file reads per
// call. Invalidated whenever any feeder fires (spend / audit / watcher /
// chat-session) so the cache never serves stale data after a real event.
const SNAPSHOT_CACHE_TTL_MS = 1_500;

// ── reusable zero arrays — frozen so the same allocation is shared across snapshots
const ZERO_7: number[] = Object.freeze([0, 0, 0, 0, 0, 0, 0]) as unknown as number[];

// ── session default ───────────────────────────────────────────────────────────
const DEFAULT_SESSION: PulseSession = {
  modelId: null,
  modelLabel: null,
  provider: null,
  mode: 'agent',
  sessionTokens: 0,
};

// ── types ─────────────────────────────────────────────────────────────────────

export interface ChatSessionInfo {
  modelId: string;
  modelLabel: string;
  provider: string;
  /** Chat mode label (agent / plan / chat / debug / etc) — passed through
   *  to the Session card as-is. Not the permission gate. */
  mode: string;
  sessionTokens: number;
}

// ── PulseAggregator ───────────────────────────────────────────────────────────

export class PulseAggregator {
  private session: PulseSession = { ...DEFAULT_SESSION };
  private watcherRing: PulseWatcherEntry[] = [];

  // Cleanup handles returned by event-listener registrations.
  private cleanups: Array<() => void> = [];

  // Snapshot result cache — invalidated by any notify*/onChange call.
  private cachedSnapshot: PulseSnapshot | null = null;
  private cachedAt = 0;

  // Tool-call ring buffer — capped at TOOL_RING_SIZE, oldest entry dropped when full.
  private toolRing: Array<{ ts: number; name: string }> = [];

  constructor(
    private readonly getMainWindow: () => BrowserWindow | null,
    private readonly spendManager: SpendManager,
    private readonly llmAuditLog: LLMAuditLog,
    private readonly gitStatusPoller: GitStatusPoller,
    private readonly _gitService: GitService,
    private readonly backgroundManager: BackgroundManager,
    private readonly _workspace: WorkspaceService,
    private readonly toolMetrics?: {
      snapshot(root: string | null, limit?: number): Array<{ tool: string; calls: number; errorRate: number; avgMs: number; avgTokens: number }>;
      byModelSnapshot?(root: string | null, minCalls?: number): Array<{ model: string; tool: string; calls: number; errorRate: number; avgTokens: number }>;
    },
    /** The crash log, so the week's failures reach a human through /pulse. */
    private readonly crashReporter?: { list(): Promise<CrashReport[]> },
    /** The renderer's Monaco markers, through DiagnosticsBridge. Optional
     *  because a host without an editor has nobody to ask — which is the
     *  `answered: false` case, not a clean workspace. */
    private readonly collectDiagnostics?: () => Promise<DiagnosticsAnswer>
  ) {}

  // ── Public API ─────────────────────────────────────────────────────────────

  /** Assemble and return a fresh PulseSnapshot. Never throws.
   *
   *  Reads the audit log ONCE (largest window — last 60 minutes is enough for
   *  audit + activity; 7-day USD bucket is a no-op until usd is on the record)
   *  and shares the result across builders. Result is cached for
   *  SNAPSHOT_CACHE_TTL_MS to absorb back-to-back IPC invokes / debounced
   *  repeated asks without re-reading the JSONL log every time. */
  async getSnapshot(): Promise<PulseSnapshot> {
    const now = Date.now();
    if (this.cachedSnapshot && now - this.cachedAt < SNAPSHOT_CACHE_TTL_MS) {
      return this.cachedSnapshot;
    }

    // Single read: 60-minute window covers buildAudit + buildActivity.
    // Records carry inputTokens/outputTokens — we also use them to derive
    // the Session card's running token tally without needing a separate
    // emitter from the agent loop.
    let recordsLastHour: Array<{
      ts: number;
      inputTokens?: number;
      outputTokens?: number;
      cacheReadTokens?: number;
      ttftMs?: number;
    }> = [];
    try {
      const sinceTs = now - 60 * 60 * 1000;
      recordsLastHour = (await this.llmAuditLog.list({ sinceTs })) ?? [];
    } catch (err) {
      logger.error('[Pulse] audit log read failed:', err);
    }

    // Roll up tokens from the last hour into the active session card. This
    // is intentionally a 60-minute window, not a per-chat tally — the card
    // is meant to surface "recent compute" not strict accounting.
    let tokensLastHour = 0;
    for (const r of recordsLastHour) {
      tokensLastHour += (r.inputTokens ?? 0) + (r.outputTokens ?? 0);
    }
    // Override the session-tokens field set by notifyChatSession with the
    // measured value from the audit log.
    const sessionWithTokens: PulseSession = {
      ...this.buildSession(),
      sessionTokens: tokensLastHour,
    };

    const [spend, crashReports] = await Promise.all([
      this.buildSpend(),
      this.crashReporter?.list().catch(() => [] as CrashReport[]) ?? Promise.resolve([] as CrashReport[]),
    ]);

    const snapshot: PulseSnapshot = {
      ts: now,
      session: sessionWithTokens,
      spend,
      git: this.buildGit(),
      lsp: await this.buildLsp(),
      audit: this.buildAuditFromRecords(recordsLastHour),
      watcher: [...this.watcherRing],
      agents: this.buildAgents(),
      activity: this.buildActivityFromRecords(recordsLastHour, now),
      toolStats: this.toolMetrics?.snapshot(this._workspace.getRoot()) ?? [],
      modelToolStats: this.toolMetrics?.byModelSnapshot?.(this._workspace.getRoot())?.slice(0, 8) ?? [],
      crashes: summarizeCrashes(crashReports, now),
    };

    this.cachedSnapshot = snapshot;
    this.cachedAt = now;
    return snapshot;
  }

  /** Invalidate the snapshot cache so the next getSnapshot() rebuilds. */
  private invalidate(): void {
    this.cachedSnapshot = null;
    this.cachedAt = 0;
  }

  /**
   * Listen to the feeders, so a snapshot asked for after something changed is
   * not the 1.5-second-old one.
   *
   * It used to BROADCAST on each of these. Nothing was listening: the
   * renderer's Pulse dashboard — nine cards, a sparkline and a store — was an
   * orphaned island that nothing imported, so `usePulse.init()` never ran and
   * `api.pulse.onChanged` was never subscribed. The feature survives as the
   * `/pulse` slash command, which calls `getSnapshot()` directly.
   *
   * `onRecord` fires on EVERY outbound request, and a snapshot reads up to an
   * hour of the audit JSONL plus git status, diagnostics, tasks and subagents.
   * That was real work, once per request, serialised over IPC to nobody.
   */
  start(): void {
    // Spend: subscribe to onChange — covers limit edits AND usage updates
    // (SpendManager.notify() fires from both paths). No need for a separate
    // 30s poll, which only added file I/O for no new information.
    const unsubSpend = this.spendManager.onChange(() => {
      this.invalidate();
    });
    this.cleanups.push(unsubSpend);

    const unsubAudit = this.llmAuditLog.onRecord(() => {
      this.invalidate();
    });
    this.cleanups.push(unsubAudit);

    // BackgroundManager — subscribe directly to task state changes.
    const unsubBg = this.backgroundManager.onChange(() => {
      this.invalidate();
    });
    this.cleanups.push(unsubBg);
  }

  /** Disconnect all listeners and clear polling intervals. */
  stop(): void {
    for (const cleanup of this.cleanups) {
      try { cleanup(); } catch { /* ignore */ }
    }
    this.cleanups = [];

  }

  /** Called from chat manager when active model / mode / tokens change. */
  notifyChatSession(s: ChatSessionInfo): void {
    this.session = { ...s };
    this.invalidate();
  }

  /** Append a watcher event to the ring buffer and trigger a broadcast. */
  notifyWatcherEvent(filePath: string, kind: 'created' | 'modified' | 'deleted'): void {
    const entry: PulseWatcherEntry = { path: filePath, kind, ts: Date.now() };
    this.watcherRing.unshift(entry);
    if (this.watcherRing.length > WATCHER_RING_SIZE) {
      this.watcherRing.length = WATCHER_RING_SIZE;
    }
    this.invalidate();
  }

  /** Record a tool execution — feeds writesLastHour / editsLastHour / readsLastHour. */
  notifyToolExecuted(toolName: string): void {
    this.toolRing.push({ ts: Date.now(), name: toolName });
    if (this.toolRing.length > TOOL_RING_SIZE) {
      this.toolRing.shift();
    }
    // Tool calls happen at high frequency; only invalidate the cache — the
    // broadcast is intentionally NOT scheduled here so we don't flood IPC
    // with a re-render on every single tool call. The audit card values will
    // be updated on the next naturally-triggered broadcast (spend / watcher /
    // session change) or via the direct getSnapshot() invoke path.
    this.invalidate();
  }

  // ── Private: snapshot assembly ─────────────────────────────────────────────

  private buildSession(): PulseSession {
    return { ...this.session };
  }

  private async buildSpend(): Promise<PulseSpend> {
    try {
      const status = await this.spendManager.status();
      return {
        // Passed through, not defaulted: `?? 0` here is where "nobody priced
        // this" became "you spent nothing", two layers before the card that
        // prints it at 28px.
        ...(status.usage.todayUsd === undefined ? {} : { todayUsd: status.usage.todayUsd }),
        dailyLimitUsd: null, // SpendLimits uses token-based daily limit, not USD
        // 7-day USD bucket is a no-op until AuditLLMRequest carries `usd`.
        // Reading the audit log to fill it with zeros wasted ~one I/O per
        // snapshot — instead return a flat zero array directly. When usd
        // lands on the record, swap this for a real reduction over the
        // 7-day window read shared by getSnapshot().
        last7DaysUsd: ZERO_7,
        blocked: status.blocked,
      };
    } catch (err) {
      logger.error('[Pulse] buildSpend failed:', err);
      // The read failed, so nothing is known about spend — including that it
      // was zero.
      return { dailyLimitUsd: null, last7DaysUsd: ZERO_7, blocked: false };
    }
  }

  private buildGit(): PulseGit {
    try {
      const latest = this.gitStatusPoller.getLatest();
      if (!latest) {
        return { isRepo: false, branch: '', ahead: 0, behind: 0, dirtyCount: 0, untrackedCount: 0 };
      }
      const untrackedCount = latest.files.filter((f) => f.status === '??').length;
      const dirtyCount = latest.files.filter((f) => f.status !== '??').length;
      return {
        isRepo: true,
        branch: latest.branch,
        ahead: latest.ahead,
        behind: latest.behind,
        dirtyCount,
        untrackedCount,
      };
    } catch (err) {
      logger.error('[Pulse] buildGit failed:', err);
      return { isRepo: false, branch: '', ahead: 0, behind: 0, dirtyCount: 0, untrackedCount: 0 };
    }
  }

  /**
   * The workspace's diagnostics, or null when nobody answered.
   *
   * This returned four zeros with a TODO saying the renderer would overlay
   * its own cache on top. Nothing overlays anything: the Pulse dashboard
   * was deleted 2026-09-19 and `/pulse` — which puts this in the MODEL's
   * prompt — is the only reader left. So every snapshot asserted a clean
   * workspace. The bridge one module over has had the real answer all
   * along, including whether anyone was there to give it.
   */
  private async buildLsp(): Promise<PulseLsp | null> {
    if (!this.collectDiagnostics) return null;
    try {
      return countDiagnostics(await this.collectDiagnostics());
    } catch (err) {
      // A snapshot never throws — and a failed ask is nobody answering.
      logger.error('[Pulse] buildLsp failed:', err);
      return null;
    }
  }

  private buildAuditFromRecords(
    records: Array<{
      ts: number;
      inputTokens?: number;
      cacheReadTokens?: number;
      ttftMs?: number;
      systemSha256?: string;
    }>
  ): PulseAudit {
    const cutoff = Date.now() - 60 * 60 * 1000;
    let writesLastHour = 0;
    let editsLastHour = 0;
    let readsLastHour = 0;

    for (const entry of this.toolRing) {
      if (entry.ts < cutoff) continue;
      if (TOOL_WRITE_SET.has(entry.name)) {
        writesLastHour++;
      } else if (TOOL_EDIT_SET.has(entry.name)) {
        editsLastHour++;
      } else if (TOOL_READ_SET.has(entry.name)) {
        readsLastHour++;
      }
    }

    // Only requests where the provider actually answered the question count
    // toward the rate; the rest are not zeroes, they are silence.
    let cachedTokens = 0;
    let promptTokens = 0;
    let reporting = 0;
    for (const r of records) {
      if (r.cacheReadTokens === undefined || !r.inputTokens) continue;
      reporting++;
      cachedTokens += r.cacheReadTokens;
      promptTokens += r.inputTokens;
    }

    // One prefix is the healthy shape. More than one means something rebuilt
    // the cacheable half mid-session, which no cache can survive.
    const prefixes = new Set(
      records.map((r) => r.systemSha256).filter((h): h is string => typeof h === 'string')
    );

    const ttfts = records
      .map((r) => r.ttftMs)
      .filter((t): t is number => typeof t === 'number' && t >= 0)
      .sort((a, b) => a - b);

    return {
      writesLastHour,
      editsLastHour,
      readsLastHour,
      llmRequestsLastHour: records.length,
      promptCacheRate: reporting > 0 && promptTokens > 0 ? cachedTokens / promptTokens : null,
      distinctPrefixes: prefixes.size > 0 ? prefixes.size : null,
      ttftP50Ms: ttfts.length > 0 ? ttfts[Math.floor((ttfts.length - 1) / 2)]! : null,
    };
  }

  private buildAgents(): PulseAgentEntry[] {
    try {
      const tasks = this.backgroundManager.list();

      // Map BackgroundTask status → PulseAgentEntry status.
      // BackgroundTask uses 'pending'/'aborted'; Pulse uses 'queued'/'cancelled'.
      const mapStatus = (
        s: 'pending' | 'running' | 'completed' | 'failed' | 'aborted'
      ): PulseAgentEntry['status'] => {
        if (s === 'pending') return 'queued';
        if (s === 'aborted') return 'cancelled';
        return s;
      };

      return tasks
        .map((t) => ({
          id: t.id,
          title: t.prompt.length > 60 ? t.prompt.slice(0, 57) + '…' : t.prompt,
          status: mapStatus(t.status),
          // Use the most recent state-change timestamp available.
          ts: t.endedAt ?? t.startedAt ?? t.createdAt,
        }))
        .sort((a, b) => b.ts - a.ts)
        .slice(0, 8);
    } catch (err) {
      logger.error('[Pulse] buildAgents failed:', err);
      return [];
    }
  }

  private buildActivityFromRecords(
    records: Array<{ ts: number }>,
    now: number
  ): PulseActivityBucket[] {
    /**
     * Activity score per 5-minute bucket = count of LLM audit records whose
     * timestamp falls within that window. Records are reused from the single
     * audit-log read in getSnapshot() — no additional I/O per snapshot.
     * Buckets are oldest-first; bucket 11 covers the most recent 5 minutes.
     */
    const buckets: PulseActivityBucket[] = Array.from(
      { length: ACTIVITY_BUCKET_COUNT },
      (_, i) => ({
        ts: now - (ACTIVITY_BUCKET_COUNT - i) * ACTIVITY_BUCKET_MS,
        score: 0,
      })
    );

    for (const r of records) {
      const age = now - r.ts;
      const bucketIdx = Math.floor(
        (ACTIVITY_BUCKET_COUNT * ACTIVITY_BUCKET_MS - age) / ACTIVITY_BUCKET_MS
      );
      if (bucketIdx >= 0 && bucketIdx < ACTIVITY_BUCKET_COUNT) {
        const b = buckets[bucketIdx];
        if (b) b.score += 1;
      }
    }

    return buckets;
  }

  // ── Private: debounced broadcast ───────────────────────────────────────────

}
