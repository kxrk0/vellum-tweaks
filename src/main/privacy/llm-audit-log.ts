import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { app } from 'electron';
import type { AuditLLMRequest } from '../../shared/types';

const FILE = 'llm-audit.jsonl';
const MAX_RECORDS = 10_000;

export class LLMAuditLog {
  private logPath = path.join(app.getPath('userData'), FILE);
  private listeners = new Set<(record: AuditLLMRequest) => void>();

  async record(record: Omit<AuditLLMRequest, 'id'>): Promise<AuditLLMRequest> {
    const full: AuditLLMRequest = { id: crypto.randomBytes(6).toString('hex'), ...record };
    try {
      await fs.appendFile(this.logPath, JSON.stringify(full) + '\n', 'utf8');
      await this.trim();
    } catch { /* best effort */ }
    for (const l of this.listeners) l(full);
    return full;
  }

  private async trim(): Promise<void> {
    try {
      const stat = await fs.stat(this.logPath);
      if (stat.size < 5 * 1024 * 1024) return; // only trim if >5MB
      const raw = await fs.readFile(this.logPath, 'utf8');
      const lines = raw.split('\n').filter(Boolean);
      if (lines.length > MAX_RECORDS) {
        await fs.writeFile(this.logPath, lines.slice(-MAX_RECORDS).join('\n') + '\n', 'utf8');
      }
    } catch { /* best effort */ }
  }

  async list(opts?: { limit?: number; sinceTs?: number }): Promise<AuditLLMRequest[]> {
    try {
      const raw = await fs.readFile(this.logPath, 'utf8');
      const all = raw.split('\n').filter(Boolean).map((l) => JSON.parse(l) as AuditLLMRequest);
      let result = all.reverse();
      if (opts?.sinceTs) result = result.filter((r) => r.ts >= opts.sinceTs!);
      if (opts?.limit) result = result.slice(0, opts.limit);
      return result;
    } catch { return []; }
  }

  async clear(): Promise<void> {
    try { await fs.unlink(this.logPath); } catch { /* ignore */ }
  }

  async exportJson(): Promise<string> {
    const all = await this.list();
    return JSON.stringify(all, null, 2);
  }

  async exportCsv(): Promise<string> {
    const all = await this.list();
    const headers = [
      'id', 'ts', 'provider', 'model', 'chatId',
      'inputTokens', 'outputTokens', 'cacheReadTokens', 'redactionCount',
      'promptSha256', 'durationMs', 'status', 'errorKind',
    ];
    const rows = [headers.join(',')];
    for (const r of all) {
      const vals: (string | number | undefined)[] = [
        r.id, r.ts, r.provider, r.model, r.chatId ?? '',
        r.inputTokens ?? '', r.outputTokens ?? '', r.cacheReadTokens ?? '', r.redactionCount,
        r.promptSha256, r.durationMs ?? '', r.status, r.errorKind ?? '',
      ];
      rows.push(
        vals
          .map((v) => String(v).replace(/"/g, '""'))
          .map((v) => /[,"\n]/.test(v) ? `"${v}"` : v)
          .join(',')
      );
    }
    return rows.join('\n');
  }

  static hashPrompt(text: string): string {
    return crypto.createHash('sha256').update(text).digest('hex');
  }

  onRecord(listener: (record: AuditLLMRequest) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}
