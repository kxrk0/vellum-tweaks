import fs from 'node:fs/promises';
import path from 'node:path';
import { app, BrowserWindow } from 'electron';

export interface CrashReport {
  id: string;
  ts: number;
  source: 'main' | 'renderer';
  type: 'uncaught' | 'rejection' | 'react' | 'gpu-process';
  message: string;
  stack?: string;
  context?: Record<string, unknown>;
}

const CRASH_LOG = 'crashes.jsonl';
const MAX_REPORTS = 200;

/**
 * Parse the crash JSONL, SKIPPING any corrupt/truncated line rather than
 * letting one bad line throw and hide EVERY recorded crash. This matters
 * precisely here: a crash that kills the process mid-`appendFile` can leave a
 * half-written last line, and the old `lines.map(JSON.parse)` threw on it →
 * `list()`'s catch returned `[]`, so the crash hid all 199 valid reports.
 */
export function parseCrashLog(raw: string): CrashReport[] {
  const out: CrashReport[] = [];
  for (const line of raw.split('\n')) {
    if (!line) continue;
    try {
      out.push(JSON.parse(line) as CrashReport);
    } catch {
      // Corrupt/partial line — skip it, keep the rest.
    }
  }
  return out;
}

export interface CrashClass {
  /** First line of the message, the part that names the failure. */
  message: string;
  count: number;
  lastTs: number;
  source: CrashReport['source'];
}

export interface CrashSummary {
  /** Window the counts cover, in ms. */
  windowMs: number;
  total: number;
  /** Distinct failures in the window, most frequent first, capped. */
  classes: CrashClass[];
}

export const CRASH_SUMMARY_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const CRASH_SUMMARY_CLASSES = 5;

/**
 * Group recent crashes by what failed.
 *
 * The log has existed for months and nothing read it: five entries in a row
 * said a CSP rule was killing syntax highlighting in every packaged build, and
 * the fact reached a human only because someone opened the file by hand. A
 * count a person can see — in `/pulse`, in `vellum doctor` — is the difference
 * between a log and a signal. Pure so the grouping can be tested without a
 * filesystem.
 */
export function summarizeCrashes(
  reports: readonly CrashReport[],
  now = Date.now(),
  windowMs = CRASH_SUMMARY_WINDOW_MS
): CrashSummary {
  const since = now - windowMs;
  const byMessage = new Map<string, CrashClass>();
  let total = 0;
  for (const r of reports) {
    if (typeof r.ts !== 'number' || r.ts < since) continue;
    total++;
    const message = String(r.message ?? '').split('\n')[0]!.trim().slice(0, 120) || '(no message)';
    const key = `${r.source}:${message}`;
    const cur = byMessage.get(key);
    if (cur) {
      cur.count++;
      if (r.ts > cur.lastTs) cur.lastTs = r.ts;
    } else {
      byMessage.set(key, { message, count: 1, lastTs: r.ts, source: r.source });
    }
  }
  const classes = [...byMessage.values()]
    .sort((a, b) => b.count - a.count || b.lastTs - a.lastTs)
    .slice(0, CRASH_SUMMARY_CLASSES);
  return { windowMs, total, classes };
}

export class CrashReporter {
  /** A getter, not an instance: the window is recreated on reopen, and a
   *  captured one is "destroyed" from then on. */
  private getWindow: () => BrowserWindow | null = () => null;
  private logPath = path.join(app.getPath('userData'), CRASH_LOG);

  setWindow(get: () => BrowserWindow | null) { this.getWindow = get; }

  /** Reloads attempted in this window of time — the loop guard below. */
  private recoveries: number[] = [];

  /**
   * A dead renderer is a GREY RECTANGLE.
   *
   * Nothing in the app noticed: the crash was written to a JSONL nobody had
   * open and the window sat there painted its background colour, with no
   * error, no overlay, and no way back but the task manager (user screenshot
   * 2026-09-14, 02:00 — a window with nothing in it). The ErrorBoundary cannot
   * help here; it is React, and React died with the process.
   *
   * So main reloads it. Bounded, because a renderer that dies ON BOOT would
   * otherwise reload forever: three attempts inside five minutes, and after
   * that the window is left alone and the reason is logged, since a flashing
   * window is worse than a still one.
   */
  recoverWindow(reason: string): void {
    const WINDOW_MS = 5 * 60_000;
    const MAX_RECOVERIES = 3;
    const now = Date.now();
    this.recoveries = this.recoveries.filter((t) => now - t < WINDOW_MS);
    if (this.recoveries.length >= MAX_RECOVERIES) {
      console.error(`[crash] ${reason} — not reloading again (${MAX_RECOVERIES} times in 5 minutes)`);
      return;
    }
    this.recoveries.push(now);
    try {
      const win = this.getWindow();
      if (!win || win.isDestroyed()) return;
      console.error(`[crash] ${reason} — reloading the window`);
      win.reload();
      // A crashed renderer can leave the window hidden behind whatever the
      // user switched to; the reload is only useful if they can see it.
      if (win.isMinimized()) win.restore();
    } catch (err) {
      console.error('[crash] window recovery failed:', err);
    }
  }

  async record(report: Omit<CrashReport, 'id' | 'ts'>): Promise<CrashReport> {
    const full: CrashReport = {
      id: Math.random().toString(36).slice(2, 11),
      ts: Date.now(),
      ...report,
    };
    try {
      await fs.appendFile(this.logPath, JSON.stringify(full) + '\n', 'utf8');
      await this.trim();
    } catch { /* best effort */ }
    // The broadcast must not be able to throw. It used to: with the window
    // closed, `send` threw "Object has been destroyed", the rejection landed
    // in the unhandledRejection handler, which called record() again — 185
    // reports in one second, every one of them this method reporting itself.
    try {
      const win = this.getWindow();
      if (win && !win.isDestroyed()) win.webContents.send('crash:reported', full);
    } catch { /* the window went away mid-send — the log line is the record */ }
    return full;
  }

  private async trim(): Promise<void> {
    try {
      const raw = await fs.readFile(this.logPath, 'utf8');
      const lines = raw.split('\n').filter(Boolean);
      if (lines.length > MAX_REPORTS) {
        await fs.writeFile(this.logPath, lines.slice(-MAX_REPORTS).join('\n') + '\n', 'utf8');
      }
    } catch { /* best effort */ }
  }

  async list(): Promise<CrashReport[]> {
    try {
      const raw = await fs.readFile(this.logPath, 'utf8');
      return parseCrashLog(raw);
    } catch { return []; }
  }

  async clear(): Promise<void> {
    try { await fs.unlink(this.logPath); } catch { /* ignore */ }
  }

  async sendRemote(_report: CrashReport, _endpoint: string): Promise<{ ok: boolean; error?: string }> {
    // TODO: opt-in HTTP POST to user-configured endpoint. Stubbed for now.
    return { ok: false, error: 'Remote crash reporting not configured.' };
  }
}

export function installMainProcessHandlers(reporter: CrashReporter) {
  process.on('uncaughtException', (err) => {
    void reporter.record({
      source: 'main',
      type: 'uncaught',
      message: err.message,
      stack: err.stack,
    });
  });
  process.on('unhandledRejection', (reason) => {
    const err = reason instanceof Error ? reason : new Error(String(reason));
    void reporter.record({
      source: 'main',
      type: 'rejection',
      message: err.message,
      stack: err.stack,
    });
  });
  app.on('child-process-gone', (_event, details) => {
    void reporter.record({
      source: 'main',
      type: 'gpu-process',
      message: `child process gone: ${details.type} (${details.reason})`,
      context: details as unknown as Record<string, unknown>,
    });
  });
  app.on('render-process-gone', (_event, _wc, details) => {
    void reporter.record({
      source: 'renderer',
      type: 'gpu-process',
      message: `render process gone: ${details.reason}`,
      context: details as unknown as Record<string, unknown>,
    });
    if (details.reason === 'clean-exit') return;
    reporter.recoverWindow(`render process gone: ${details.reason}`);
  });
}
