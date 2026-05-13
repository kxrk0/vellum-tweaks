import fs from 'node:fs/promises';
import path from 'node:path';
import { app } from 'electron';
import type { LLMAuditLog } from '../privacy/llm-audit-log';
import type { SpendLimits, SpendStatus, SpendUsage, AuditLLMRequest } from '../../shared/types';

const FILE = 'spend-limits.json';

const DEFAULTS: SpendLimits = {
  dailyTokens: null,
  monthlyTokens: null,
  warnThreshold: 0.8,
};

export class SpendManager {
  private limits: SpendLimits = { ...DEFAULTS };
  private listeners = new Set<() => void>();

  constructor(private auditLog: LLMAuditLog) {}

  async load(): Promise<void> {
    const file = path.join(app.getPath('userData'), FILE);
    try {
      const raw = await fs.readFile(file, 'utf8');
      this.limits = { ...DEFAULTS, ...JSON.parse(raw) as Partial<SpendLimits> };
    } catch { /* use defaults */ }
    this.notify();
  }

  async setLimits(patch: Partial<SpendLimits>): Promise<void> {
    this.limits = { ...this.limits, ...patch };
    const file = path.join(app.getPath('userData'), FILE);
    await fs.writeFile(file, JSON.stringify(this.limits, null, 2), 'utf8');
    this.notify();
  }

  getLimits(): SpendLimits { return { ...this.limits }; }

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
    for (const r of records) {
      const i = r.inputTokens ?? 0;
      const o = r.outputTokens ?? 0;
      const usd = this.estimateUsd(r);
      if (r.ts >= today) {
        usage.today.input += i;
        usage.today.output += o;
        usage.today.total += i + o;
        todayUsd += usd;
      }
      if (r.ts >= monthStart) {
        usage.month.input += i;
        usage.month.output += o;
        usage.month.total += i + o;
        monthUsd += usd;
      }
    }
    if (this.limits.priceTable) {
      usage.todayUsd = Math.round(todayUsd * 100) / 100;
      usage.monthUsd = Math.round(monthUsd * 100) / 100;
    }
    return usage;
  }

  private estimateUsd(r: AuditLLMRequest): number {
    const price = this.limits.priceTable?.[r.model];
    if (!price) return 0;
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
