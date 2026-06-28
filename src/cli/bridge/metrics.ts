/**
 * metrics — small helpers used by `/spark`, `/profile`, and friends.
 * Reads the same `llm-audit.jsonl` file the agent writes via
 * `LLMAuditLog`, so both surfaces (and the Electron app's audit
 * inspector) stay in lockstep.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface AuditEntry {
  ts: number;
  provider?: string;
  model?: string;
  inputTokens?: number;
  outputTokens?: number;
  durationMs?: number;
  status?: string;
}

const SPARK_CHARS = '▁▂▃▄▅▆▇█';

function auditPath(): string {
  return path.join(os.homedir(), '.vellum', 'cli', 'llm-audit.jsonl');
}

export function readAuditEntries(maxLines = 50_000): AuditEntry[] {
  try {
    const raw = fs.readFileSync(auditPath(), 'utf8');
    const lines = raw.split('\n').filter(Boolean);
    return lines
      .slice(-maxLines)
      .map((line) => {
        try {
          return JSON.parse(line) as AuditEntry;
        } catch {
          return null;
        }
      })
      .filter((x): x is AuditEntry => x !== null);
  } catch {
    return [];
  }
}

/** Build a `▁▂▃▄▅▆▇█` sparkline from a numeric series. */
export function sparkline(values: number[]): string {
  if (values.length === 0) return '';
  const max = Math.max(...values);
  if (max === 0) return SPARK_CHARS[0]!.repeat(values.length);
  return values
    .map((v) => {
      const idx = Math.min(SPARK_CHARS.length - 1, Math.round((v / max) * (SPARK_CHARS.length - 1)));
      return SPARK_CHARS[idx] ?? SPARK_CHARS[0]!;
    })
    .join('');
}

/** Bucket audit entries by `YYYY-MM-DD` over the trailing `days` window. */
export function bucketByDay(entries: AuditEntry[], days: number): Array<{ day: string; in: number; out: number; count: number }> {
  const now = new Date();
  const buckets: Array<{ day: string; in: number; out: number; count: number }> = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(now.getTime() - i * 86_400_000);
    buckets.push({ day: d.toISOString().slice(0, 10), in: 0, out: 0, count: 0 });
  }
  const indexByDay = new Map(buckets.map((b, i) => [b.day, i]));
  for (const e of entries) {
    const day = new Date(e.ts).toISOString().slice(0, 10);
    const idx = indexByDay.get(day);
    if (idx === undefined) continue;
    const b = buckets[idx]!;
    b.in += e.inputTokens ?? 0;
    b.out += e.outputTokens ?? 0;
    b.count += 1;
  }
  return buckets;
}

/** Percentile helper — `p` is 0..1. Returns 0 for an empty input. */
export function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor(sorted.length * p));
  return sorted[idx] ?? 0;
}
