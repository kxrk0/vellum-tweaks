import Database from 'better-sqlite3';
import { app } from 'electron';
import * as path from 'node:path';

let dbInstance: Database.Database | null = null;

export function getDb(): Database.Database {
  if (dbInstance) return dbInstance;
  const dbPath = path.join(app.getPath('userData'), 'vellum.db');
  dbInstance = new Database(dbPath);
  dbInstance.pragma('journal_mode = WAL');
  dbInstance.pragma('foreign_keys = ON');
  migrate(dbInstance);
  return dbInstance;
}

export function migrate(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS chats (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT 'New chat',
      created INTEGER NOT NULL,
      updated INTEGER NOT NULL,
      provider TEXT,
      model TEXT,
      mode TEXT,
      archived INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS chats_ws_updated ON chats(workspace_id, updated DESC);

    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      chat_id TEXT NOT NULL,
      role TEXT NOT NULL,
      content_blocks TEXT NOT NULL,
      ts INTEGER NOT NULL,
      FOREIGN KEY (chat_id) REFERENCES chats(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS messages_chat ON messages(chat_id, ts);

    -- ── tool_calls — flattened tool_use / tool_result blocks ───────
    --   * one row per agent tool invocation (id = anthropic tool_use_id)
    --   * input + result are JSON strings; result_ts/is_error fill in
    --     when the matching tool_result arrives on the next role:'user'
    --     turn
    --   * chat_id is denormalised so per-chat audit + fork-aware lookups
    --     stay O(N tool_calls in chat) without joining messages
    --   * message_id points at the assistant message that emitted the
    --     tool_use; ON DELETE CASCADE keeps the row pruned when the
    --     parent chat is wiped (cascades through messages)
    CREATE TABLE IF NOT EXISTS tool_calls (
      id TEXT NOT NULL,
      chat_id TEXT NOT NULL,
      message_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      input TEXT NOT NULL,
      result TEXT,
      is_error INTEGER NOT NULL DEFAULT 0,
      ts INTEGER NOT NULL,
      result_ts INTEGER,
      PRIMARY KEY (chat_id, id),
      FOREIGN KEY (chat_id) REFERENCES chats(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS tool_calls_chat_ts ON tool_calls(chat_id, ts);
    CREATE INDEX IF NOT EXISTS tool_calls_name ON tool_calls(name);
    CREATE INDEX IF NOT EXISTS tool_calls_message ON tool_calls(message_id);
  `);

  // Idempotent column add for databases created before `archived` existed.
  const chatCols = db.prepare(`PRAGMA table_info(chats)`).all() as Array<{ name: string }>;
  if (!chatCols.some((c) => c.name === 'archived')) {
    db.exec(`ALTER TABLE chats ADD COLUMN archived INTEGER NOT NULL DEFAULT 0`);
  }

  // ── Full-text search over messages.body — contentless FTS5 mirror.
  // Sidebar search and `/find` slash command query this. Updates flow
  // through the INSERT/DELETE triggers below; we keep FTS in sync with
  // `messages` automatically, so any new appendMessage shows up in
  // search results immediately.
  db.exec(`
    CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
      chat_id UNINDEXED,
      role UNINDEXED,
      body,
      tokenize='unicode61 remove_diacritics 2'
    );

    CREATE TRIGGER IF NOT EXISTS messages_fts_delete AFTER DELETE ON messages
    BEGIN
      DELETE FROM messages_fts WHERE rowid = old.id;
    END;
  `);

  // ── Backfill: tool_calls from messages.content_blocks
  // Runs once when the table is empty AND there are existing messages.
  // Skipped on every subsequent boot.
  try {
    const toolCount = (db.prepare('SELECT COUNT(*) AS n FROM tool_calls').get() as { n: number }).n;
    const anyMsgs = (db.prepare('SELECT COUNT(*) AS n FROM messages').get() as { n: number }).n;
    if (toolCount === 0 && anyMsgs > 0) {
      const BATCH = 500;
      let offset = 0;
      const insertCall = db.prepare(
        'INSERT OR IGNORE INTO tool_calls (id, chat_id, message_id, name, input, ts) VALUES (?, ?, ?, ?, ?, ?)'
      );
      const updateResult = db.prepare(
        'UPDATE tool_calls SET result = ?, is_error = ?, result_ts = ? WHERE chat_id = ? AND id = ?'
      );
      while (offset < anyMsgs) {
        const rows = db.prepare(
          'SELECT id, chat_id, role, content_blocks, ts FROM messages ORDER BY id LIMIT ? OFFSET ?'
        ).all(BATCH, offset) as Array<{ id: number; chat_id: string; role: string; content_blocks: string; ts: number }>;
        if (rows.length === 0) break;
        const tx = db.transaction((batch: typeof rows): void => {
          for (const r of batch) {
            syncToolCalls(db, r.id, r.chat_id, r.role, r.content_blocks, r.ts, insertCall, updateResult);
          }
        });
        tx(rows);
        offset += rows.length;
      }
    }
  } catch {
    // Non-fatal — boot continues even if backfill encounters bad JSON.
  }

  // Backfill: populate FTS from existing messages once (no-op after the
  // first run because we keep the FTS in sync via triggers + manual INSERT
  // in appendMessage). Bounded — process in 500-row batches so a large
  // history doesn't stall boot.
  const ftsCount = (db.prepare('SELECT COUNT(*) AS n FROM messages_fts').get() as { n: number }).n;
  const msgCount = (db.prepare('SELECT COUNT(*) AS n FROM messages').get() as { n: number }).n;
  if (ftsCount < msgCount) {
    try {
      const BATCH = 500;
      let offset = 0;
      while (offset < msgCount) {
        const rows = db.prepare(
          'SELECT id, chat_id, role, content_blocks FROM messages ORDER BY id LIMIT ? OFFSET ?'
        ).all(BATCH, offset) as Array<{ id: number; chat_id: string; role: string; content_blocks: string }>;
        if (rows.length === 0) break;
        const insertStmt = db.prepare(
          'INSERT INTO messages_fts(rowid, chat_id, role, body) VALUES (?, ?, ?, ?)'
        );
        const tx = db.transaction((batch: typeof rows): void => {
          for (const r of batch) {
            insertStmt.run(r.id, r.chat_id, r.role, extractTextFromBlocks(r.content_blocks));
          }
        });
        tx(rows);
        offset += rows.length;
      }
    } catch {
      // Backfill failure is non-fatal — search just returns fewer hits
      // until the next migration run. App boots fine either way.
    }
  }
}

/**
 * Extract searchable text from a serialised `content_blocks` JSON blob.
 * Only `text`-type blocks are indexed; tool_use input + tool_result raw
 * content + thinking + image blocks are excluded so the model's chain-
 * of-thought / tool plumbing doesn't poison full-text search results.
 */
export function extractTextFromBlocks(contentBlocksJson: string): string {
  try {
    const blocks = JSON.parse(contentBlocksJson);
    if (typeof blocks === 'string') return blocks;
    if (!Array.isArray(blocks)) return '';
    return blocks
      .map((b: unknown) => {
        if (b && typeof b === 'object' && 'type' in b) {
          const block = b as { type: string; text?: string };
          if (block.type === 'text' && typeof block.text === 'string') return block.text;
        }
        return '';
      })
      .filter(Boolean)
      .join(' ');
  } catch {
    return '';
  }
}

/**
 * Walk the content_blocks of a freshly inserted message and reflect any
 * tool_use / tool_result blocks into the `tool_calls` table.
 *
 * Called by ChatPersistence.appendMessage (live writes) and by the
 * boot-time backfill loop. Idempotent — INSERT OR IGNORE on the tool_use
 * insert path means a re-run skips already-recorded rows.
 *
 * Stmts are passed in so the caller controls the prepared-statement cache
 * (each statement is created once per process); the function itself stays
 * pure and easy to unit test in isolation.
 */
export function syncToolCalls(
  _db: Database.Database,
  messageId: number,
  chatId: string,
  role: string,
  contentBlocksJson: string,
  ts: number,
  insertCall: Database.Statement,
  updateResult: Database.Statement,
): void {
  let blocks: unknown;
  try {
    blocks = JSON.parse(contentBlocksJson);
  } catch {
    return;
  }
  if (!Array.isArray(blocks)) return;

  for (const block of blocks as unknown[]) {
    if (typeof block !== 'object' || block === null || !('type' in block)) continue;
    const b = block as Record<string, unknown>;

    if (role === 'assistant' && b['type'] === 'tool_use') {
      const id = b['id'];
      const name = b['name'];
      if (typeof id !== 'string' || typeof name !== 'string') continue;
      const input = JSON.stringify(b['input'] ?? {});
      insertCall.run(id, chatId, messageId, name, input, ts);
      continue;
    }

    if (role === 'user' && b['type'] === 'tool_result') {
      const id = b['tool_use_id'];
      if (typeof id !== 'string') continue;
      const isError = b['is_error'] === true ? 1 : 0;
      const rawContent = b['content'];
      const result =
        typeof rawContent === 'string'
          ? rawContent
          : JSON.stringify(rawContent ?? null);
      updateResult.run(result, isError, ts, chatId, id);
    }
  }
}

export function closeDb(): void {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
}
