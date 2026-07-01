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
  `);

  // Idempotent column add for databases created before `archived` existed.
  const chatCols = db.prepare(`PRAGMA table_info(chats)`).all() as Array<{ name: string }>;
  if (!chatCols.some((c) => c.name === 'archived')) {
    db.exec(`ALTER TABLE chats ADD COLUMN archived INTEGER NOT NULL DEFAULT 0`);
  }

  // Migrate the old project-less sentinel to an empty workspace id. Early
  // builds stored standalone chats under 'no-workspace' — a truthy string that
  // matched no project AND failed the sidebar's `!workspaceId` Chats filter, so
  // those chats vanished from the UI. The empty string is the canonical
  // project-less id. Idempotent: a no-op once migrated.
  db.exec(`UPDATE chats SET workspace_id = '' WHERE workspace_id = 'no-workspace'`);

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

  // Backfill: populate FTS from existing messages once (no-op after the
  // first run because we keep the FTS in sync via triggers + manual INSERT
  // in appendMessage). Bounded — process in 500-row batches so a large
  // history doesn't stall boot.
  const ftsCount = (db.prepare('SELECT COUNT(*) AS n FROM messages_fts').get() as { n: number }).n;
  const msgCount = (db.prepare('SELECT COUNT(*) AS n FROM messages').get() as { n: number }).n;
  if (ftsCount < msgCount) {
    try {
      const BATCH = 500;
      // Only insert rows NOT already mirrored into FTS. The previous version
      // re-inserted ALL messages by rowid; rows already present (from
      // appendMessage / forkChat) collided on rowid, the whole transaction
      // threw, and because ftsCount stayed < msgCount the backfill re-failed
      // on every subsequent boot. Selecting only missing ids is idempotent.
      const selectMissing = db.prepare(
        `SELECT id, chat_id, role, content_blocks
           FROM messages
          WHERE id NOT IN (SELECT rowid FROM messages_fts)
          ORDER BY id
          LIMIT ?`
      );
      const insertStmt = db.prepare(
        'INSERT INTO messages_fts(rowid, chat_id, role, body) VALUES (?, ?, ?, ?)'
      );
      for (;;) {
        const rows = selectMissing.all(BATCH) as Array<{
          id: number; chat_id: string; role: string; content_blocks: string;
        }>;
        if (rows.length === 0) break;
        const tx = db.transaction((batch: typeof rows): void => {
          for (const r of batch) {
            insertStmt.run(r.id, r.chat_id, r.role, extractTextFromBlocks(r.content_blocks));
          }
        });
        tx(rows);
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

export function closeDb(): void {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
}
