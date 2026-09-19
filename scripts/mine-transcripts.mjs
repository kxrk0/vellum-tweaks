#!/usr/bin/env node
/**
 * Read the archive back.
 *
 * Every conversation this app has had is in `messages`, and until now nothing
 * ever read it. The eval measures twelve synthetic tasks on whichever model is
 * cheap; this measures what actually happened, on the models actually used,
 * against the repositories actually worked on.
 *
 *   node scripts/mine-transcripts.mjs                  # the dev app's database
 *   node scripts/mine-transcripts.mjs --db <path>      # any vellum.db
 *   node scripts/mine-transcripts.mjs --chat <prefix>  # one conversation
 *   node scripts/mine-transcripts.mjs --json
 *
 * Read-only: the database is copied to a temp file first, WAL and all, because
 * the app may be running and a reader that takes a lock on it is a reader that
 * freezes the window.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { callsFrom, summarise } from './transcript-mining.mjs';

function die(msg) {
  process.stderr.write(`[mine] ${msg}\n`);
  process.exit(1);
}

function parseArgs(argv) {
  const out = { db: null, chat: null, json: false, limit: 0 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') out.json = true;
    else if (a === '--db') out.db = argv[++i];
    else if (a === '--chat') out.chat = argv[++i];
    else if (a === '--limit') out.limit = Number(argv[++i]) || 0;
    else die(`unknown argument: ${a}`);
  }
  return out;
}

/** The app's own database, dev build first — that is the one being worked in. */
function defaultDb() {
  const appData = process.env.APPDATA ?? path.join(os.homedir(), 'AppData', 'Roaming');
  for (const dir of ['vellum-code-dev', 'vellum-code']) {
    const p = path.join(appData, dir, 'vellum.db');
    if (fs.existsSync(p)) return p;
  }
  return path.join(os.homedir(), '.vellum', 'cli', 'vellum.db');
}

/** Copy the database and its write-ahead log somewhere private before opening
 *  it. Without the -wal the newest conversations are simply missing. */
function snapshotDb(src) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vlm-mine-'));
  const dst = path.join(dir, 'vellum.db');
  fs.copyFileSync(src, dst);
  for (const ext of ['-wal', '-shm']) {
    if (fs.existsSync(src + ext)) fs.copyFileSync(src + ext, dst + ext);
  }
  return { dst, dir };
}

const pct = (n, of) => (of === 0 ? '0%' : `${Math.round((n / of) * 100)}%`);

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const source = opts.db ? path.resolve(opts.db) : defaultDb();
  if (!fs.existsSync(source)) die(`no database at ${source}`);

  const { dst, dir } = snapshotDb(source);
  let rows;
  try {
    const db = new DatabaseSync(dst);
    const where = opts.chat ? `WHERE chat_id LIKE '${opts.chat.replace(/'/g, '')}%'` : '';
    rows = db
      .prepare(`SELECT chat_id, role, content_blocks FROM messages ${where} ORDER BY chat_id, ts`)
      .all();
    db.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }

  const messages = [];
  const chats = new Set();
  for (const r of rows) {
    chats.add(r.chat_id);
    let content;
    try {
      content = JSON.parse(r.content_blocks);
    } catch {
      continue;
    }
    messages.push({ role: r.role, content });
  }

  const calls = callsFrom(messages);
  const trimmed = opts.limit > 0 ? calls.slice(-opts.limit) : calls;
  const s = summarise(trimmed);

  if (opts.json) {
    process.stdout.write(JSON.stringify({ source, chats: chats.size, ...s }, null, 2) + '\n');
    return;
  }

  process.stdout.write(
    `\n${path.basename(path.dirname(source))} — ${chats.size} conversations, ` +
      `${s.calls} tool calls, ${s.failed} failed (${pct(s.failed, s.calls)})` +
      (s.unanswered ? `, ${s.unanswered} never answered` : '') +
      '\n\n'
  );

  process.stdout.write('  tool                    calls   failed\n');
  for (const t of s.byTool.slice(0, 14)) {
    process.stdout.write(
      `  ${t.name.padEnd(22)} ${String(t.calls).padStart(6)}   ${String(t.failed).padStart(6)}` +
        ` ${pct(t.failed, t.calls).padStart(5)}\n`
    );
  }

  process.stdout.write(
    `\n  repeated-approach guard fires at 3 of a shape in a row:\n` +
      `    runs of 3 or more: ${s.runsOfThreePlus}    longest run: ${s.longestRun}\n` +
      `\n  after a failure, the model went straight back to the same target ` +
      `${s.retriedImmediately} time(s),\n` +
      `    and that immediate retry worked ${s.immediateRecovered} time(s) ` +
      `(${pct(s.immediateRecovered, s.retriedImmediately)});\n` +
      `    ${s.abandoned} failure(s) were never returned to at all.\n\n`
  );

  if (s.topShapes.length > 0) {
    process.stdout.write('  the walls, by calls spent on them:\n');
    for (const t of s.topShapes) {
      process.stdout.write(`  ${String(t.count).padStart(4)}  ${t.tool}: ${t.shape.slice(0, 96)}\n`);
    }
    process.stdout.write('\n');
  }
}

main();
