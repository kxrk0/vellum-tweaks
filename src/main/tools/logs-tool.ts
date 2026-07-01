import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { app } from 'electron';
import type { Tool, ToolContext, ToolResult } from './types';

const MAX_LINES_PER_CALL = 500;
const MAX_BYTES = 32_768;
const TAIL_READ_BUFFER = 256 * 1024;

/**
 * read_recent_logs — surface the tail of the app's electron-log file so the
 * agent can diagnose its own previous runs. Useful when the user says
 * "something broke earlier — what does the log say?" or when triaging a
 * tool failure that left only a thin error message.
 *
 * Read order: the active main.log, then any archived rotations (in
 * lexicographic timestamp order, newest first) until either `lines` is
 * satisfied or MAX_BYTES is hit. Optional `grep` regex filters lines on
 * the way through.
 */
export const readRecentLogsTool: Tool = {
  capability: 'read',
  destructive: false,
  definition: {
    name: 'read_recent_logs',
    description: [
      'Read the most recent lines from the Vellum app log (main.log).',
      'Use to diagnose issues from earlier in this session — tool failures,',
      'crashes, startup warnings. Output capped at 500 lines / 32 KB.',
    ].join(' '),
    input_schema: {
      type: 'object',
      properties: {
        lines: {
          type: 'number',
          description: 'How many tail lines to return (default 200, max 500).',
        },
        grep: {
          type: 'string',
          description: 'Optional case-insensitive regex; only matching lines are kept.',
        },
      },
      required: [],
    },
  },
  async execute(input: Record<string, unknown>, _ctx: ToolContext): Promise<ToolResult> {
    // Clamp to [1, MAX]: a bare `Number(x) || 200` lets a negative through, and
    // a negative `wanted` makes collectChronologicalTail's `>= wanted` guard true
    // immediately → it returns no lines for a perfectly valid request.
    const wanted = Math.min(Math.max(1, Math.floor(Number(input['lines'] ?? 200) || 200)), MAX_LINES_PER_CALL);
    const grepRaw = typeof input['grep'] === 'string' ? (input['grep'] as string).trim() : '';
    let grep: RegExp | null = null;
    if (grepRaw) {
      try {
        grep = new RegExp(grepRaw, 'i');
      } catch (err) {
        return {
          content: `read_recent_logs: invalid grep regex "${grepRaw}" — ${err instanceof Error ? err.message : String(err)}`,
          isError: true,
        };
      }
    }

    const logDir = path.join(app.getPath('userData'), 'logs');
    const files = await listLogFilesNewestFirst(logDir);
    if (files.length === 0) {
      return { content: `No log files found at ${logDir}.` };
    }

    // Read each rotation's tail (newest file first), then assemble in true
    // chronological order. The old code appended each file's block as it read
    // them — newest file first — so when the tail spanned a rotation boundary
    // the OLDER file's (earlier) lines were printed BELOW the newer file's
    // (later) lines, scrambling the timeline. collectChronologicalTail budgets
    // newest-first but emits the oldest file's block first.
    const filesNewestFirst: string[][] = [];
    for (const file of files) {
      filesNewestFirst.push(await tailLines(file, TAIL_READ_BUFFER));
    }
    const collected = collectChronologicalTail(filesNewestFirst, wanted, MAX_BYTES, grep);

    if (collected.length === 0) {
      const hint = grep ? ` matching /${grepRaw}/i` : '';
      return { content: `No log lines${hint} found.` };
    }

    const header = grep
      ? `Last ${collected.length} log line(s) matching /${grepRaw}/i:`
      : `Last ${collected.length} log line(s):`;
    return { content: `${header}\n\`\`\`\n${collected.join('\n')}\n\`\`\`` };
  },
};

/**
 * Assemble the chronological tail across rotated log files. `filesNewestFirst`
 * holds each file's lines in chronological order, with the newest FILE first
 * (the order `listLogFilesNewestFirst` returns). We budget newest-first — the
 * most recent lines win the line/byte caps — but emit the oldest file's block
 * first so the combined output reads oldest→newest across rotation boundaries.
 */
export function collectChronologicalTail(
  filesNewestFirst: string[][],
  wanted: number,
  maxBytes: number,
  grep: RegExp | null
): string[] {
  const blocks: string[][] = [];
  let byteBudget = maxBytes;
  let total = 0;
  for (const lines of filesNewestFirst) {
    if (total >= wanted || byteBudget <= 0) break;
    const picked: string[] = []; // newest-first within this file
    for (let i = lines.length - 1; i >= 0; i--) {
      if (total + picked.length >= wanted) break;
      const line = lines[i] ?? '';
      if (grep && !grep.test(line)) continue;
      if (line.length > byteBudget) break;
      picked.push(line);
      byteBudget -= line.length + 1;
    }
    picked.reverse(); // chronological within the file
    blocks.push(picked); // blocks[0] = newest file
    total += picked.length;
  }
  // Newest file was collected first but holds the most-recent lines → emit it
  // LAST so the timeline isn't scrambled at the rotation boundary.
  return blocks.reverse().flat();
}

async function listLogFilesNewestFirst(dir: string): Promise<string[]> {
  let names: string[];
  try {
    names = await fs.readdir(dir);
  } catch {
    return [];
  }
  const candidates = names.filter((n) => n === 'main.log' || /^main\..+\.log$/.test(n));
  const stats = await Promise.all(
    candidates.map(async (n) => {
      try {
        const full = path.join(dir, n);
        const stat = await fs.stat(full);
        return { full, mtime: stat.mtimeMs };
      } catch {
        return null;
      }
    })
  );
  return stats
    .filter((s): s is { full: string; mtime: number } => s !== null)
    .sort((a, b) => b.mtime - a.mtime)
    .map((s) => s.full);
}

async function tailLines(file: string, maxBytes: number): Promise<string[]> {
  let stat;
  try {
    stat = await fs.stat(file);
  } catch {
    return [];
  }
  const start = Math.max(0, stat.size - maxBytes);
  let fh;
  try {
    fh = await fs.open(file, 'r');
  } catch {
    return [];
  }
  try {
    const length = stat.size - start;
    const buf = Buffer.alloc(length);
    await fh.read(buf, 0, length, start);
    const text = buf.toString('utf-8');
    const lines = text.split(/\r?\n/);
    // If we sliced into the middle of a line, drop the leading fragment.
    if (start > 0 && lines.length > 0) lines.shift();
    // Drop trailing empty from final \n.
    if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
    return lines;
  } finally {
    await fh.close().catch(() => {});
  }
}
