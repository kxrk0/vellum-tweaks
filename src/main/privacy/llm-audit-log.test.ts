import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';

let userData: string;
vi.mock('electron', () => ({ app: { getPath: () => userData } }));

import { LLMAuditLog } from './llm-audit-log';

/**
 * The audit log is the only record of what was spent: `SpendManager`
 * computes today's and this month's totals from `list()` alone, and
 * `assertNotBlocked()` is the one gate in front of every provider call.
 *
 * `list()` used to parse every line inside a single try and return `[]` from
 * the catch, so ONE malformed line discarded up to 10,000 records — and the
 * budget block silently switched off with them. A truncated last line is the
 * ordinary outcome of the app dying mid-`appendFile`, which is a thing that
 * happens often enough to ship a crash reporter for.
 */

function line(over: Record<string, unknown>): string {
  return JSON.stringify({
    id: 'a1', ts: Date.now(), provider: 'anthropic', model: 'claude-opus-5',
    inputTokens: 1000, outputTokens: 100, redactionCount: 0,
    userMessageSha256: 'x', status: 'ok', ...over,
  });
}

let log: LLMAuditLog;
let file: string;

beforeEach(() => {
  userData = mkdtempSync(path.join(tmpdir(), 'vlm-audit-'));
  file = path.join(userData, 'llm-audit.jsonl');
  log = new LLMAuditLog();
});

afterEach(() => {
  rmSync(userData, { recursive: true, force: true });
});

describe('a damaged audit log', () => {
  it('keeps every record before a truncated final line', async () => {
    writeFileSync(
      file,
      [line({ id: 'a' }), line({ id: 'b' }), line({ id: 'c' }), '{"id":"d","ts":17'].join('\n')
    );

    const all = await log.list();

    expect(all.map((r) => r.id)).toEqual(['c', 'b', 'a']);
    // What spend actually sums must survive intact.
    expect(all.reduce((n, r) => n + (r.inputTokens ?? 0) + (r.outputTokens ?? 0), 0)).toBe(3300);
  });

  it('keeps the records on both sides of a corrupt line', async () => {
    writeFileSync(file, [line({ id: 'a' }), 'not json at all', line({ id: 'c' })].join('\n'));

    expect((await log.list()).map((r) => r.id)).toEqual(['c', 'a']);
  });

  it('reads an absent log as empty, not as a failure', async () => {
    expect(await log.list()).toEqual([]);
  });

  it('still migrates the records it keeps', async () => {
    writeFileSync(
      file,
      [JSON.stringify({ id: 'a', ts: 1, provider: 'p', model: 'm', redactionCount: 0, promptSha256: 'deadbeef', status: 'ok' }), '}{'].join('\n')
    );

    expect((await log.list())[0]?.userMessageSha256).toBe('deadbeef');
  });
});

/**
 * The CSV export is two parallel arrays that have to stay in step.
 *
 * `exportCsv` builds a header list and a value list by hand, in order, and
 * nothing compared them. Dropping or adding one entry on either side does not
 * fail to compile and does not throw — it SHIFTS every column after it, so
 * `redactionCount` lands under `cacheWriteTokens` and a reader believes a
 * number that belongs to another field. A missing column is the smaller of
 * the two failures and was the one a mutation sweep could still walk through.
 */
describe('the CSV export', () => {
  it('keeps the header and the row the same width', async () => {
    writeFileSync(file, line({}) + String.fromCharCode(10));
    const csv = await log.exportCsv();
    const [header, row] = csv.trim().split(String.fromCharCode(10));
    expect(header!.split(',').length).toBe(row!.split(',').length);
  });

  it('carries both cache counters, under their own names', async () => {
    writeFileSync(
      file,
      line({ inputTokens: 41200, cacheReadTokens: 40000, cacheWriteTokens: 1000 }) +
        String.fromCharCode(10)
    );
    const csv = await log.exportCsv();
    const [header, row] = csv.trim().split(String.fromCharCode(10));
    const cols = header!.split(',');
    const vals = row!.split(',');
    const at = (name) => vals[cols.indexOf(name)];
    expect(cols).toContain('cacheWriteTokens');
    expect(at('inputTokens')).toBe('41200');
    expect(at('cacheReadTokens')).toBe('40000');
    expect(at('cacheWriteTokens')).toBe('1000');
    // The field AFTER them, so a shifted column is caught rather than a
    // missing one being the whole test.
    expect(at('redactionCount')).toBe('0');
  });

  it('leaves a counter the provider never sent empty, not zero', async () => {
    writeFileSync(file, line({}) + String.fromCharCode(10));
    const csv = await log.exportCsv();
    const [header, row] = csv.trim().split(String.fromCharCode(10));
    const cols = header!.split(',');
    const vals = row!.split(',');
    expect(vals[cols.indexOf('cacheReadTokens')]).toBe('');
    expect(vals[cols.indexOf('cacheWriteTokens')]).toBe('');
  });
});
