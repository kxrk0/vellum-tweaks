#!/usr/bin/env node
/**
 * Read the archive back.
 *
 * Every conversation this app has had is in `messages`, and until now nothing
 * ever read it. The eval measures twelve synthetic tasks on whichever model is
 * cheap; this measures what actually happened, on the models actually used,
 * against the repositories actually worked on.
 *
 *   node scripts/mine-transcripts.mjs                  # every archive on this machine
 *   node scripts/mine-transcripts.mjs --db <path>      # exactly one vellum.db
 *   node scripts/mine-transcripts.mjs --chat <prefix>  # one conversation
 *   node scripts/mine-transcripts.mjs --cost         # where the context goes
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
import {
  analyseArchive,
  reportLines,
  pct,
  day,
  archiveSources,
  chatKey,
  chatIdOf,
  CHARS_PER_TOKEN,
} from './transcript-mining.mjs';

function die(msg) {
  process.stderr.write(`[mine] ${msg}\n`);
  process.exit(1);
}

function parseArgs(argv) {
  const out = { db: null, chat: null, json: false, limit: 0, cost: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') out.json = true;
    else if (a === '--cost') out.cost = true;
    else if (a === '--db') out.db = argv[++i];
    else if (a === '--chat') out.chat = argv[++i];
    else if (a === '--limit') out.limit = Number(argv[++i]) || 0;
    else die(`unknown argument: ${a}`);
  }
  return out;
}

/** Every archive this machine holds, dev build first. */
function defaultSources() {
  return archiveSources({
    appData: process.env.APPDATA ?? path.join(os.homedir(), 'AppData', 'Roaming'),
    home: os.homedir(),
    exists: (p) => fs.existsSync(p),
  });
}

/** What a source is CALLED — the directory holding it, which is the build. */
const sourceName = (p) => path.basename(path.dirname(p));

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

function main() {
  const opts = parseArgs(process.argv.slice(2));
  // `--db` means exactly this one; without it, every archive on the machine.
  const sources = opts.db ? [path.resolve(opts.db)] : defaultSources();
  if (sources.length === 0) die('no vellum.db found — pass --db <path>');
  for (const s of sources) if (!fs.existsSync(s)) die(`no database at ${s}`);

  // Out here because the report needs them after every database is closed
  // and its snapshot swept.
  const rows = [];
  const kinds = new Map();
  // Which archives structurally cannot answer "whose error was it".
  const noOutcomeTable = new Set();
  for (const source of sources) readInto(source, opts, rows, kinds, noOutcomeTable);

  reportOn(sources, opts, rows, kinds, noOutcomeTable);
}

/**
 * One database into the shared piles.
 *
 * A chat id is namespaced by its source. Two builds cannot share a
 * conversation, and merging on a bare id would join two histories into one
 * — the boundary `analyseArchive` exists to respect, since a flat walk
 * reads a file opened in two chats as a re-read and joins a failure run
 * across a gap no history spans.
 */
function readInto(source, opts, rows, kinds, noOutcomeTable) {
  const { dst, dir } = snapshotDb(source);
  try {
    const db = new DatabaseSync(dst);
    // Whose error each failed call answered with. The transcript cannot say:
    // a persisted tool_result carries `type`, `tool_use_id`, `content` and
    // `is_error` and nothing else. Rows written before `tool_outcomes`
    // existed simply have none, and the report says `unrecorded` rather than
    // counting them as the tool's fault.
    try {
      // Added to, never replaced: one archive's outcomes are not the
      // archive's, and an assignment here would keep the last database's
      // and report every earlier kind as unrecorded.
      for (const r of db.prepare('SELECT tool_use_id, kind FROM tool_outcomes').all()) {
        kinds.set(r.tool_use_id, r.kind);
      }
    } catch {
      // An archive from before the table existed. Every errored call in it
      // is UNRECORDABLE, which is a different fact from a kind nobody
      // wrote — and the comment above claimed this distinction for months
      // while this catch swallowed it.
      noOutcomeTable.add(sourceName(source));
    }
    const where = opts.chat ? `WHERE chat_id LIKE '${opts.chat.replace(/'/g, '')}%'` : '';
    for (const r of db
      .prepare(`SELECT chat_id, role, ts, content_blocks FROM messages ${where} ORDER BY chat_id, ts`)
      .all()) {
      rows.push({ ...r, chat_id: chatKey(sourceName(source), r.chat_id) });
    }
    db.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function reportOn(sources, opts, rows, kinds, noOutcomeTable) {

  const byChat = new Map();
  const chats = new Set();
  for (const r of rows) {
    chats.add(r.chat_id);
    let content;
    try {
      content = JSON.parse(r.content_blocks);
    } catch {
      continue;
    }
    if (!byChat.has(r.chat_id)) byChat.set(r.chat_id, []);
    byChat.get(r.chat_id).push({ role: r.role, ts: r.ts, content });
  }

  // Everything goes through the one walk that keeps conversation boundaries.
  // A flat walk reads a file opened in two chats as a re-read and joins a
  // failure run across a boundary no history spans.
  const { summary: s, census, reads, fill } = analyseArchive(byChat, kinds, noOutcomeTable);

  if (opts.json) {
    process.stdout.write(
      JSON.stringify({ sources, chats: chats.size, ...s, census, reads, fill }, null, 2) + '\n'
    );
    return;
  }

  process.stdout.write(
    reportLines({
      sourceNames: sources.map(sourceName),
      chats: chats.size,
      summary: s,
      noOutcomeTable,
    }).join('\n') + '\n'
  );

  if (opts.cost) printCost(census, reads, fill);
}

/**
 * Where a conversation's characters go, and what the compactor thought.
 *
 * Kept behind a flag because it is a different question from "what failed":
 * this one is about the bill, and answering both at once buries each.
 */
function printCost(c, r, fill) {
  const tok = (n) => Math.round(n / CHARS_PER_TOKEN).toLocaleString();
  const row = (label, chars) =>
    `  ${label.padEnd(18)} ${chars.toLocaleString().padStart(10)} chars  ~${tok(chars).padStart(8)} tokens` +
    `  ${pct(chars, c.totalChars).padStart(5)}\n`;

  process.stdout.write('  where the characters are:\n');
  process.stdout.write(row('reasoning', c.thinkingChars));
  process.stdout.write(row('tool results', c.resultChars));
  process.stdout.write(row('assistant prose', c.assistantTextChars));
  process.stdout.write(row('user messages', c.userChars));

  process.stdout.write('\n  results by tool:\n');
  for (const t of c.byTool.slice(0, 8)) {
    process.stdout.write(
      `  ${t.name.padEnd(20)} ${String(t.calls).padStart(5)} calls ${t.chars.toLocaleString().padStart(10)} chars` +
        `  avg ${String(Math.round(t.chars / t.calls)).padStart(5)}  max ${String(t.max).padStart(6)}\n`
    );
  }

  process.stdout.write(
    `\n  ${r.reads} read(s); ${r.repeats} re-read the same range (${pct(r.repeats, r.reads)}), ` +
      `${r.repeatsWithoutWrite} of those with no write in between,\n` +
      `    costing ${r.repeatChars.toLocaleString()} chars (~${tok(r.repeatChars)} tokens).\n`
  );

  // Reasoning is not sent to any provider here but Anthropic, so an estimate
  // that counts it is measuring a window nobody was asked to fill.
  process.stdout.write('\n  fill estimate per conversation — what it counted vs what is sent:\n');
  const long = fill.filter((f) => f.messages >= 20).sort((a, b) => b.messages - a.messages);
  for (const f of long.slice(0, 8)) {
    process.stdout.write(
      `  ${chatIdOf(f.chat).slice(0, 8)}  ${String(f.messages).padStart(4)} msgs   ` +
        `counted ${f.counted.toLocaleString().padStart(8)}   sent ${f.sent.toLocaleString().padStart(8)}   ` +
        `over by ${pct(f.counted - f.sent, f.counted)}\n`
    );
  }
  if (long.length === 0) process.stdout.write('  (no conversation long enough to say)\n');
  process.stdout.write('\n');
}

main();
