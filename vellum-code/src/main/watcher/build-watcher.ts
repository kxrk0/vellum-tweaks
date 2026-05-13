/**
 * BuildWatcher — monitors a live terminal session's output stream for
 * compiler / linter error patterns and broadcasts WatcherErrorEvent
 * payloads to the renderer when it finds one.
 *
 * Usage: instantiate once per session you want to watch, call attach()
 * with an output-line callback produced by subscribing to the terminal's
 * output IPC channel, then call detach() when the session ends.
 */

import type { BrowserWindow } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { WatcherErrorEvent } from '@shared/types';

// ── error pattern registry ────────────────────────────────────────────────────

interface ErrorPattern {
  source: WatcherErrorEvent['source'];
  /** Regex tested against a single output line. */
  re: RegExp;
  /**
   * Extract a human-readable message and optional location string from the
   * line. Return null to suppress this match (e.g. duplicate / noise).
   */
  extract(line: string): { message: string; location?: string } | null;
}

const PATTERNS: ErrorPattern[] = [
  // TypeScript: src/foo.ts(10,5): error TS2304: Cannot find name 'x'.
  {
    source: 'typescript',
    re: /^.+\.tsx?\(\d+,\d+\):\s+error\s+TS\d+:/,
    extract(line) {
      const m = /^(.+\.tsx?)\((\d+),(\d+)\):\s+(error\s+TS\d+:\s+.+)$/.exec(line.trim());
      if (!m) return null;
      const [, file = '', row = '0', col = '0', msg = ''] = m;
      return { message: msg.trim(), location: `${file}:${row}:${col}` };
    }
  },
  // ESLint: /abs/path/file.ts:10:5  error  Description  rule-name
  {
    source: 'eslint',
    re: /^\s*\S+\.\w+:\d+:\d+\s+(error|warning)\s+/,
    extract(line) {
      const m =
        /^\s*(\S+\.\w+):(\d+):(\d+)\s+(error|warning)\s+(.+?)\s+(\S+)$/.exec(line.trim());
      if (!m) return null;
      const [, file = '', row = '0', col = '0', , msg = ''] = m;
      return { message: msg.trim(), location: `${file}:${row}:${col}` };
    }
  },
  // Generic error lines
  {
    source: 'generic',
    re: /\b(Error|Exception|FAILED|Failed):/,
    extract(line) {
      const trimmed = line.trim();
      if (trimmed.length < 10) return null;
      return { message: trimmed.slice(0, 200) };
    }
  }
];

// ── dedup window ──────────────────────────────────────────────────────────────

/** Suppress identical (source+location) errors within this window (ms). */
const DEDUP_TTL = 10_000;

interface RecentKey {
  key: string;
  at: number;
}

// ── BuildWatcher ──────────────────────────────────────────────────────────────

export class BuildWatcher {
  private readonly recent: RecentKey[] = [];

  constructor(
    private readonly sessionId: string,
    private readonly mainWindow: BrowserWindow
  ) {}

  /** Feed one line of terminal output through the pattern matcher. */
  processLine(line: string): void {
    for (const pattern of PATTERNS) {
      if (!pattern.re.test(line)) continue;

      const extracted = pattern.extract(line);
      if (!extracted) continue;

      const dedupKey = `${pattern.source}:${extracted.location ?? extracted.message.slice(0, 60)}`;
      const now = Date.now();

      // Expire old entries.
      const cutoff = now - DEDUP_TTL;
      for (let i = this.recent.length - 1; i >= 0; i--) {
        const entry = this.recent[i];
        if (entry && entry.at < cutoff) {
          this.recent.splice(i, 1);
        }
      }

      // Suppress duplicate.
      if (this.recent.some((r) => r.key === dedupKey)) return;

      this.recent.push({ key: dedupKey, at: now });

      const event: WatcherErrorEvent = {
        source: pattern.source,
        message: extracted.message,
        location: extracted.location,
        sessionId: this.sessionId
      };

      if (!this.mainWindow.isDestroyed()) {
        this.mainWindow.webContents.send(IPC.Watcher.ErrorDetected, event);
      }

      // Only fire the first matching pattern per line.
      return;
    }
  }

  /** Feed a potentially multi-line output chunk (splits on newlines). */
  processChunk(chunk: string): void {
    for (const line of chunk.split(/\r?\n/)) {
      if (line.trim()) this.processLine(line);
    }
  }
}
