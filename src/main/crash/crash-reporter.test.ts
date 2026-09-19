import { describe, it, expect, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => '/tmp/vellum-crash-test' }, BrowserWindow: class {} }));

import { parseCrashLog, summarizeCrashes, CrashReporter } from './crash-reporter';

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
/**
 * The log had existed for months and nothing read it. This is the grouping
 * that turns it into a number a person sees.
 */
describe('summarizeCrashes', () => {
  const NOW = 10_000_000_000;
  const DAY = 24 * 60 * 60 * 1000;
  const rep = (message: string, ts: number, source: 'main' | 'renderer' = 'renderer') =>
    ({ id: message + ts, ts, source, type: 'uncaught' as const, message });

  it('groups by first line of the message, most frequent first', () => {
    const s = summarizeCrashes(
      [
        rep('WebAssembly.instantiate(): CSP\nat foo', NOW - DAY),
        rep('WebAssembly.instantiate(): CSP\nat bar', NOW - 2 * DAY),
        rep('isLong is not defined', NOW - DAY),
      ],
      NOW
    );
    expect(s.total).toBe(3);
    expect(s.classes.map((c) => [c.message, c.count])).toEqual([
      ['WebAssembly.instantiate(): CSP', 2],
      ['isLong is not defined', 1],
    ]);
  });

  it('ignores anything older than the window', () => {
    const s = summarizeCrashes([rep('old', NOW - 30 * DAY), rep('new', NOW - DAY)], NOW);
    expect(s.total).toBe(1);
    expect(s.classes[0]!.message).toBe('new');
  });

  it('keeps the newest timestamp for a class', () => {
    const s = summarizeCrashes([rep('x', NOW - 3 * DAY), rep('x', NOW - DAY)], NOW);
    expect(s.classes[0]!.lastTs).toBe(NOW - DAY);
  });

  it('separates the same message from main and renderer', () => {
    const s = summarizeCrashes([rep('boom', NOW - DAY, 'main'), rep('boom', NOW - DAY, 'renderer')], NOW);
    expect(s.classes).toHaveLength(2);
  });

  it('is empty for an empty log', () => {
    expect(summarizeCrashes([], NOW)).toEqual({ windowMs: 7 * DAY, total: 0, classes: [] });
  });
});

describe('CrashReporter.record', () => {
  const report = { source: 'main' as const, type: 'rejection' as const, message: 'boom' };

  it('records without touching the window at all', async () => {
    // It used to broadcast here, and with the window closed `send` threw
    // "Object has been destroyed" — the rejection reached the
    // unhandledRejection handler, which called record() again: 185 reports in
    // one second, every one of them this method reporting itself. Nothing ever
    // listened for that broadcast, so it is gone and the loop cannot exist.
    const reporter = new CrashReporter();
    const send = vi.fn();
    reporter.setWindow(() => ({ isDestroyed: () => false, webContents: { send } }) as never);
    await expect(reporter.record(report)).resolves.toMatchObject({ message: 'boom' });
    expect(send).not.toHaveBeenCalled();
  });
});

describe('CrashReporter.recoverWindow', () => {
  it('does not throw when the window is gone', async () => {
    const reporter = new CrashReporter();
    const reload = vi.fn();
    reporter.setWindow(() => ({ isDestroyed: () => true, reload }) as never);
    expect(() => reporter.recoverWindow('render process gone')).not.toThrow();
    expect(reload).not.toHaveBeenCalled();
  });

  it('survives a reload that throws mid-way', () => {
    const reporter = new CrashReporter();
    reporter.setWindow(() => ({
      isDestroyed: () => false,
      reload: () => { throw new Error('Object has been destroyed'); },
    }) as never);
    expect(() => reporter.recoverWindow('render process gone')).not.toThrow();
  });

  it('reads the window through the getter each time, so a recreated window is found', () => {
    // A captured instance dies on recreate — the same trap the updater
    // documents. Recovery is now the only consumer of the getter.
    const reporter = new CrashReporter();
    const reload = vi.fn();
    let win: unknown = null;
    reporter.setWindow(() => win as never);
    reporter.recoverWindow('first');
    expect(reload).not.toHaveBeenCalled();
    win = { isDestroyed: () => false, isMinimized: () => false, reload };
    reporter.recoverWindow('second');
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('stops reloading after three tries in five minutes', () => {
    const reporter = new CrashReporter();
    const reload = vi.fn();
    reporter.setWindow(() => ({ isDestroyed: () => false, isMinimized: () => false, reload }) as never);
    for (let i = 0; i < 5; i++) reporter.recoverWindow('loop');
    // A renderer that crashes on load would otherwise reload forever.
    expect(reload).toHaveBeenCalledTimes(3);
  });
});
