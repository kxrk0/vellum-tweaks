/**
 * BuildWatcher — reads a live terminal session's output for compiler and
 * linter errors and broadcasts `WatcherErrorEvent` to the renderer, where
 * `WatcherToast` shows it with a Fix action that fills the composer.
 *
 * Fed from `TerminalManager.appendBuffer` for the user's OWN sessions. The
 * agent's are left alone: it reads its command output and fixes what it finds,
 * so a toast per error during an agent build is a wall in front of the work.
 *
 * The shapes here are the ones a TERMINAL delivers, which is the thing this
 * originally got wrong — it knew only the piped forms, and a program writing
 * to a TTY picks its pretty format and colours it. Measured on this repo:
 *
 *   tsc --pretty false   src/foo.ts(10,5): error TS2304: …    (piped)
 *   tsc --pretty true    src/foo.ts:10:5 - error TS2304: …    (TTY, coloured)
 *   eslint stylish       the path alone on a line, then "  12:7  error  msg  rule"
 *   eslint compact       src/foo.ts:12:7 error msg rule
 *
 * Only errors. This repo ships lint WARNINGS deliberately (CLAUDE.md: unused
 * imports are a warning, not a TS error), so matching them would spam a toast
 * per warning on the first `npm run lint`.
 */

import type { BrowserWindow } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { WatcherErrorEvent } from '@shared/types';
import { stripAnsi } from '../terminal/ansi';

// ── error pattern registry ────────────────────────────────────────────────────

interface Extracted {
  message: string;
  location?: string;
}

interface ErrorPattern {
  source: WatcherErrorEvent['source'];
  /**
   * Read one ANSI-stripped line. `file` is the path most recently seen alone
   * on a line — eslint's default formatter prints it as a header and then
   * reports positions under it. Return null when the line is not a match.
   */
  extract(line: string, file: string | null): Extracted | null;
}

/** eslint stylish header: a bare path, nothing else on the line. */
const FILE_HEADER = /^\s*([A-Za-z]:[\\/]|[.\\/])?[^\s:*?"<>|]+\.\w+\s*$/;

const PATTERNS: ErrorPattern[] = [
  {
    source: 'typescript',
    extract(line) {
      const trimmed = line.trim();
      // Piped: file(row,col): error TSxxxx: message
      const piped = /^(.+\.[cm]?tsx?)\((\d+),(\d+)\):\s+(error\s+TS\d+:\s+.+)$/.exec(trimmed);
      if (piped) {
        const [, file = '', row = '0', col = '0', msg = ''] = piped;
        return { message: msg.trim(), location: `${file}:${row}:${col}` };
      }
      // TTY: file:row:col - error TSxxxx: message
      const pretty = /^(.+\.[cm]?tsx?):(\d+):(\d+)\s+-\s+(error\s+TS\d+:\s+.+)$/.exec(trimmed);
      if (pretty) {
        const [, file = '', row = '0', col = '0', msg = ''] = pretty;
        return { message: msg.trim(), location: `${file}:${row}:${col}` };
      }
      return null;
    },
  },
  {
    source: 'eslint',
    extract(line, file) {
      // Stylish: indented "row:col  error  message  rule" under a path header.
      // The rule name is the last whitespace-separated field; dropping it keeps
      // the toast's two lines about the code and not about the config.
      const stylish = /^\s+(\d+):(\d+)\s+error\s+(.+?)(?:\s{2,}\S+)?$/.exec(line.replace(/\s+$/, ''));
      if (stylish && file) {
        const [, row = '0', col = '0', msg = ''] = stylish;
        return { message: msg.trim(), location: `${file}:${row}:${col}` };
      }
      // Compact / unix: file:row:col error message rule
      const compact = /^\s*(\S+\.\w+):(\d+):(\d+)\s+error\s+(.+?)\s+(\S+)$/.exec(line);
      if (compact) {
        const [, path = '', row = '0', col = '0', msg = ''] = compact;
        return { message: msg.trim(), location: `${path}:${row}:${col}` };
      }
      return null;
    },
  },
  {
    // The tools neither pattern names. No location to offer, so the toast can
    // only quote it — worth having for a crash the user would otherwise scroll
    // past, and nothing more.
    source: 'generic',
    extract(line) {
      const trimmed = line.trim();
      if (!/\b(Error|Exception|FAILED|Failed):/.test(trimmed)) return null;
      if (trimmed.length < 10) return null;
      return { message: trimmed.slice(0, 200) };
    },
  },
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
  /** The last path seen alone on a line — eslint's stylish file header. */
  private lastFileHeader: string | null = null;

  constructor(
    private readonly sessionId: string,
    private readonly mainWindow: BrowserWindow
  ) {}

  /** Feed one line of terminal output through the pattern matcher. */
  processLine(rawLine: string): void {
    const line = stripAnsi(rawLine);
    if (!line.trim()) return;

    if (FILE_HEADER.test(line)) {
      this.lastFileHeader = line.trim();
      return;
    }

    for (const pattern of PATTERNS) {
      const extracted = pattern.extract(line, this.lastFileHeader);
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
        sessionId: this.sessionId,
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
