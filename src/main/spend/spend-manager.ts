import fs from 'node:fs/promises';
import path from 'node:path';
import { app } from 'electron';
import type { LLMAuditLog } from '../privacy/llm-audit-log';
import type { ChatPersistence } from '../persistence/chat-store';
import type {
  SpendLimits,
  SpendStatus,
  SpendUsage,
  AuditLLMRequest,
  SpendWindow,
  SpendBreakdown,
  SpendModelRow,
  SpendChatRow,
  SpendToolRow,
} from '../../shared/types';

const FILE = 'spend-limits.json';

const DEFAULTS: SpendLimits = {
  dailyTokens: null,
  monthlyTokens: null,
  warnThreshold: 0.8,
};

export class SpendManager {
  private limits: SpendLimits = { ...DEFAULTS };
  private listeners = new Set<() => void>();
  private chatPersistence: ChatPersistence | null = null;

  constructor(private auditLog: LLMAuditLog) {}

  /** Inject ChatPersistence after it is constructed (boot order). */
  setChatPersistence(cp: ChatPersistence): void {
    this.chatPersistence = cp;
  }

  async load(): Promise<void> {
    const file = path.join(app.getPath('userData'), FILE);
    try {
      const raw = await fs.readFile(file, 'utf8');
      this.limits = { ...DEFAULTS, ...JSON.parse(raw) as Partial<SpendLimits> };
    } catch { /* use defaults */ }
    this.notify();
  }

  /**
   * Persist first, then adopt. The other order left a failed write enforcing a
   * ceiling the file had never heard of, which the next boot silently reverts —
   * the limit works until it doesn't and nothing says when.
   */
  async setLimits(patch: Partial<SpendLimits>): Promise<void> {
    const next = { ...this.limits, ...patch };
    const file = path.join(app.getPath('userData'), FILE);
    await fs.writeFile(file, JSON.stringify(next, null, 2), 'utf8');
    this.limits = next;
    this.notify();
  }

  getLimits(): SpendLimits { return { ...this.limits }; }

  /**
   * Group audit records into daily buckets (UTC) for the last `days`
   * calendar days, including today. Buckets with zero activity are
   * included so sparkline rendering doesn't need separate gap handling.
   */
  async dailySeries(days: number): Promise<import('@shared/types').SpendDayPoint[]> {
    const records = await this.auditLog.list();
    const out: import('@shared/types').SpendDayPoint[] = [];
    const todayMidnightUtc = startOfUtcDay(Date.now());
    const cap = Math.min(Math.max(Math.floor(days), 1), 90);
    const dayMs = 24 * 60 * 60 * 1000;

    // Pre-seed every bucket so empty days still render in order.
    const buckets = new Map<string, { input: number; output: number; usd: number }>();
    for (let i = cap - 1; i >= 0; i--) {
      const dayStart = todayMidnightUtc - i * dayMs;
      const key = isoDate(dayStart);
      buckets.set(key, { input: 0, output: 0, usd: 0 });
    }

    const windowStart = todayMidnightUtc - (cap - 1) * dayMs;
    for (const r of records) {
      if (r.ts < windowStart) continue;
      const key = isoDate(r.ts);
      const b = buckets.get(key);
      if (!b) continue;
      b.input += r.inputTokens ?? 0;
      b.output += r.outputTokens ?? 0;
      b.usd += this.estimateUsd(r) ?? 0;
    }

    for (const [date, b] of buckets) {
      const point: import('@shared/types').SpendDayPoint = {
        date,
        input: b.input,
        output: b.output,
        total: b.input + b.output,
      };
      if (this.limits.priceTable) {
        point.usd = Math.round(b.usd * 100) / 100;
      }
      out.push(point);
    }
    return out;
  }

  async computeUsage(): Promise<SpendUsage> {
    const records = await this.auditLog.list();
    const today = startOfDay(Date.now());
    const monthStart = startOfMonth(Date.now());
    const usage: SpendUsage = {
      today: { input: 0, output: 0, total: 0 },
      month: { input: 0, output: 0, total: 0 },
    };
    let todayUsd = 0;
    let monthUsd = 0;
    // Tokens this table cannot price, and which models they were. An unpriced
    // model costs an UNKNOWN amount; folding it in as zero turned a day of
    // real spending on Ollama Cloud and OpenRouter into "$0.00 today".
    let unpricedTokens = 0;
    const unpricedModels = new Set<string>();
    for (const r of records) {
      const i = r.inputTokens ?? 0;
      const o = r.outputTokens ?? 0;
      const usd = this.estimateUsd(r);
      if (usd === undefined && (i > 0 || o > 0)) {
        unpricedTokens += i + o;
        unpricedModels.add(r.model);
      }
      if (r.ts >= today) {
        usage.today.input += i;
        usage.today.output += o;
        usage.today.total += i + o;
        todayUsd += usd ?? 0;
      }
      if (r.ts >= monthStart) {
        usage.month.input += i;
        usage.month.output += o;
        usage.month.total += i + o;
        monthUsd += usd ?? 0;
      }
    }
    if (this.limits.priceTable) {
      usage.todayUsd = Math.round(todayUsd * 100) / 100;
      usage.monthUsd = Math.round(monthUsd * 100) / 100;
      // Published beside the number so a partial total can be read as one.
      // The figure is not wrong — it is the priced part — but on its own it
      // reads as the whole bill.
      usage.unpricedTokens = unpricedTokens;
      if (unpricedModels.size > 0) usage.unpricedModels = [...unpricedModels].sort();
    }
    return usage;
  }

  /** USD for one request, or undefined when this model has no price. Zero is
   *  a price; "not in the table" is not, and the two used to be the same
   *  value. `breakdownByModel` has always made this distinction. */
  private estimateUsd(r: AuditLLMRequest): number | undefined {
    const price = this.limits.priceTable?.[r.model];
    if (!price) return undefined;
    const inUsd = ((r.inputTokens ?? 0) / 1_000_000) * price.input;
    const outUsd = ((r.outputTokens ?? 0) / 1_000_000) * price.output;
    return inUsd + outUsd;
  }

  async status(): Promise<SpendStatus> {
    const usage = await this.computeUsage();
    let blocked = false;
    let blockedReason: SpendStatus['blockedReason'];
    const warnings: SpendStatus['warnings'] = [];
    if (this.limits.dailyTokens != null) {
      const pct = usage.today.total / this.limits.dailyTokens;
      if (pct >= 1) { blocked = true; blockedReason = 'daily'; }
      else if (pct >= this.limits.warnThreshold) warnings.push({ period: 'daily', pct });
    }
    if (this.limits.monthlyTokens != null) {
      const pct = usage.month.total / this.limits.monthlyTokens;
      if (pct >= 1) { blocked = true; blockedReason ??= 'monthly'; }
      else if (pct >= this.limits.warnThreshold) warnings.push({ period: 'monthly', pct });
    }
    return { limits: this.getLimits(), usage, blocked, blockedReason, warnings };
  }

  /** Hot-path check before sending a request. Throws SpendLimitError if blocked. */
  async assertNotBlocked(): Promise<void> {
    const s = await this.status();
    if (s.blocked) throw new SpendLimitError(s.blockedReason ?? 'daily');
  }

  async breakdown(spendWindow: SpendWindow): Promise<SpendBreakdown> {
    const [byModel, byChat, byTool] = await Promise.all([
      this.breakdownByModel(spendWindow),
      this.breakdownByChat(spendWindow),
      this.breakdownByTool(spendWindow),
    ]);
    return { window: spendWindow, byModel, byChat, byTool };
  }

  private async breakdownByModel(spendWindow: SpendWindow): Promise<SpendModelRow[]> {
    const records = await this.windowRecords(spendWindow);
    const map = new Map<string, SpendModelRow>();
    for (const r of records) {
      const key = `${r.provider}::${r.model}`;
      const existing = map.get(key);
      const i = r.inputTokens ?? 0;
      const o = r.outputTokens ?? 0;
      if (existing) {
        existing.input += i;
        existing.output += o;
        existing.total += i + o;
      } else {
        map.set(key, { model: r.model, provider: r.provider, input: i, output: o, total: i + o });
      }
    }
    const rows = Array.from(map.values()).sort((a, b) => b.total - a.total);
    if (this.limits.priceTable) {
      for (const row of rows) {
        const price = this.limits.priceTable[row.model];
        if (price) {
          row.usd = Math.round(
            ((row.input / 1_000_000) * price.input + (row.output / 1_000_000) * price.output) * 100
          ) / 100;
        }
      }
    }
    return rows;
  }

  private async breakdownByChat(spendWindow: SpendWindow, limit = 10): Promise<SpendChatRow[]> {
    const records = await this.windowRecords(spendWindow);
    const map = new Map<string, { tokens: number; usd: number }>();
    for (const r of records) {
      if (!r.chatId) continue;
      const existing = map.get(r.chatId);
      const tokens = (r.inputTokens ?? 0) + (r.outputTokens ?? 0);
      const usd = this.estimateUsd(r) ?? 0;
      if (existing) {
        existing.tokens += tokens;
        existing.usd += usd;
      } else {
        map.set(r.chatId, { tokens, usd });
      }
    }
    const sorted = Array.from(map.entries())
      .sort((a, b) => b[1].tokens - a[1].tokens)
      .slice(0, limit);

    return sorted.map(([chatId, agg]) => {
      const chatTitle = this.chatPersistence?.getChat(chatId)?.title ?? chatId;
      const row: SpendChatRow = { chatId, chatTitle, tokens: agg.tokens };
      if (this.limits.priceTable) row.usd = Math.round(agg.usd * 100) / 100;
      return row;
    });
  }

  private async breakdownByTool(spendWindow: SpendWindow): Promise<SpendToolRow[]> {
    if (!this.chatPersistence) return [];
    const records = await this.windowRecords(spendWindow);
    const chatIds = [
      ...new Set(records.map((r) => r.chatId).filter((id): id is string => Boolean(id))),
    ];
    const msgRows = this.chatPersistence.getAssistantBlocksForChats(chatIds);

    const counts = new Map<string, number>();
    for (const row of msgRows) {
      let blocks: unknown;
      try { blocks = JSON.parse(row.content_blocks); } catch { continue; }
      if (!Array.isArray(blocks)) continue;
      for (const block of blocks as unknown[]) {
        if (
          typeof block !== 'object' || block === null ||
          !('type' in block) ||
          (block as Record<string, unknown>)['type'] !== 'tool_use'
        ) continue;
        const name = (block as Record<string, unknown>)['name'];
        if (typeof name !== 'string') continue;
        counts.set(name, (counts.get(name) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 30)
      .map(([toolName, calls]) => ({ toolName, calls }));
  }

  private async windowRecords(spendWindow: SpendWindow): Promise<AuditLLMRequest[]> {
    const since = spendWindow === 'today' ? startOfDay(Date.now()) : startOfMonth(Date.now());
    return this.auditLog.list({ sinceTs: since });
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notify(): void { for (const l of this.listeners) l(); }
}

export class SpendLimitError extends Error {
  constructor(public period: 'daily' | 'monthly') {
    super(`Spend limit exceeded for ${period} window. Increase the limit in Settings → Spend Limits.`);
    this.name = 'SpendLimitError';
  }
}

function startOfDay(ts: number): number {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function startOfMonth(ts: number): number {
  const d = new Date(ts);
  d.setDate(1);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function startOfUtcDay(ts: number): number {
  const d = new Date(ts);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

function isoDate(ts: number): string {
  return new Date(ts).toISOString().slice(0, 10);
}
