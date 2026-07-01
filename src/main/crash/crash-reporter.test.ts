import { describe, it, expect, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => '/tmp/vellum-crash-test' }, BrowserWindow: class {} }));

import { parseCrashLog } from './crash-reporter';

const line = (id: string): string =>
  JSON.stringify({ id, ts: 1, source: 'main', type: 'uncaught', message: id });

describe('parseCrashLog', () => {
  it('parses every valid JSONL line', () => {
    const raw = `${line('a')}\n${line('b')}\n`;
    expect(parseCrashLog(raw).map((r) => r.id)).toEqual(['a', 'b']);
  });

  it('skips ONE corrupt line and keeps the rest (the report-hiding regression)', () => {
    // A truncated last line from a crash mid-appendFile used to throw and drop
    // all reports; now the valid ones survive.
    const raw = `${line('a')}\n${line('b')}\n{"id":"c","ts":1,"sou`; // truncated tail
    expect(parseCrashLog(raw).map((r) => r.id)).toEqual(['a', 'b']);
  });

  it('skips a corrupt line in the MIDDLE too', () => {
    const raw = `${line('a')}\nNOT JSON\n${line('c')}\n`;
    expect(parseCrashLog(raw).map((r) => r.id)).toEqual(['a', 'c']);
  });

  it('returns [] for empty or all-corrupt input', () => {
    expect(parseCrashLog('')).toEqual([]);
    expect(parseCrashLog('\n\n')).toEqual([]);
    expect(parseCrashLog('garbage\n{also bad')).toEqual([]);
  });
});
