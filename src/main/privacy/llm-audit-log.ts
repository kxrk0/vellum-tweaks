import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { app } from 'electron';
import type { AuditLLMRequest } from '../../shared/types';
import { logger } from '../core/logger';

const FILE = 'llm-audit.jsonl';
const MAX_RECORDS = 10_000;

/**
 * Records written before 2026-09-18 carry `promptSha256`, which held the
 * USER message and read as though it held the prompt. The key was renamed
 * rather than re-documented, because the next reader of a log is the one the
 * name has to be right for — and the history is carried across rather than
 * dropped, since a log that forgets on upgrade is not evidence.
 */
function migrate(r: AuditLLMRequest & { promptSha256?: string }): AuditLLMRequest {
  if (r.userMessageSha256 === undefined && r.promptSha256 !== undefined) {
    return { ...r, userMessageSha256: r.promptSha256 };
  }
  return r;
}

export class LLMAuditLog {
  private logPath = path.join(app.getPath('userData'), FILE);
  private listeners = new Set<(record: AuditLLMRequest) => void>();
  /** So `list()`'s damage warning is printed on a change, not on every poll. */
  private corruptLinesSeen = 0;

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

  /**
   * A line is a record; a record is not the file. Parsing the whole log inside
   * one try meant a single damaged line returned `[]` — and this array is the
   * only input to `SpendManager.computeUsage`, so the day's usage read as zero
   * and the budget block switched itself off with it. The app dying mid-append
   * leaves exactly that: one truncated last line.
   *
   * So each line is parsed on its own and the survivors are kept. The count of
   * unreadable ones is logged when it changes — `list()` runs every few
   * seconds behind the Pulse dashboard, and a warning per poll is noise.
   */
  async list(opts?: { limit?: number; sinceTs?: number }): Promise<AuditLLMRequest[]> {
    let raw: string;
    try {
      raw = await fs.readFile(this.logPath, 'utf8');
    } catch (err) {
      // No log yet is the ordinary state on a fresh install. Anything else —
      // permissions, a locked file — is a fact worth seeing, since the spend
      // total silently becomes zero either way.
      if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
        logger.warn('[audit] could not read the LLM audit log:', err);
      }
      return [];
    }

    const all: AuditLLMRequest[] = [];
    let corrupt = 0;
    for (const l of raw.split('\n')) {
      if (!l) continue;
      try {
        all.push(migrate(JSON.parse(l) as AuditLLMRequest));
      } catch {
        corrupt++;
      }
    }
    if (corrupt !== this.corruptLinesSeen) {
      this.corruptLinesSeen = corrupt;
      if (corrupt > 0) {
        logger.warn(
          `[audit] ${corrupt} unreadable line(s) in ${FILE}; ${all.length} record(s) kept. ` +
            'Spend totals exclude the damaged lines.'
        );
      }
    }

    let result = all.reverse();
    if (opts?.sinceTs) result = result.filter((r) => r.ts >= opts.sinceTs!);
    if (opts?.limit) result = result.slice(0, opts.limit);
    return result;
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
      'inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'redactionCount',
      'userMessageSha256', 'systemSha256', 'durationMs', 'status', 'errorKind', 'errorShape',
    ];
    const rows = [headers.join(',')];
    for (const r of all) {
      const vals: (string | number | undefined)[] = [
        r.id, r.ts, r.provider, r.model, r.chatId ?? '',
        r.inputTokens ?? '', r.outputTokens ?? '', r.cacheReadTokens ?? '',
        r.cacheWriteTokens ?? '', r.redactionCount,
        r.userMessageSha256, r.systemSha256 ?? '', r.durationMs ?? '', r.status, r.errorKind ?? '',
        r.errorShape ?? '',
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
