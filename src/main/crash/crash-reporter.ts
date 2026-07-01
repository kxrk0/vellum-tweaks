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

export class CrashReporter {
  private window: BrowserWindow | null = null;
  private logPath = path.join(app.getPath('userData'), CRASH_LOG);

  setWindow(window: BrowserWindow) { this.window = window; }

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
    this.window?.webContents.send('crash:reported', full);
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
  });
}
