import Database from 'better-sqlite3';
import { app } from 'electron';
import * as path from 'node:path';
import * as fs from 'node:fs';
import { reclaimFreeSpace } from './reclaim';

let dbInstance: Database.Database | null = null;

const BACKUP_KEEP = 5;
const BACKUP_MIN_AGE_MS = 24 * 60 * 60 * 1000;

/**
 * Every chat the user ever had lives in this one file with no other copy.
 * Cheap insurance: at most once a day, snapshot it into userData/backups/
 * (SQLite online backup API — safe against a live WAL database) and keep the
 * newest five. Failures are swallowed: a backup must never block boot.
 */
function backupIfDue(db: Database.Database, dbPath: string): void {
  try {
    const dir = path.join(path.dirname(dbPath), 'backups');
    fs.mkdirSync(dir, { recursive: true });
    const existing = fs
      .readdirSync(dir)
      .filter((f) => f.startsWith('vellum-') && f.endsWith('.db'))
      .sort();
    const newest = existing[existing.length - 1];
    if (newest) {
      const age = Date.now() - fs.statSync(path.join(dir, newest)).mtimeMs;
      if (age < BACKUP_MIN_AGE_MS) return;
    }
    const stamp = new Date().toISOString().slice(0, 10);
    const target = path.join(dir, `vellum-${stamp}.db`);
    void db
      .backup(target)
      .then(() => {
        const all = fs
          .readdirSync(dir)
          .filter((f) => f.startsWith('vellum-') && f.endsWith('.db'))
          .sort();
        for (const f of all.slice(0, Math.max(0, all.length - BACKUP_KEEP))) {
          fs.rmSync(path.join(dir, f), { force: true });
        }
      })
      .catch(() => {
        /* backup failed — retried next boot */
      });
  } catch {
    /* backups directory unavailable — skip */
  }
}

/**
 * A host that opened the file itself hands its connection over. The CLI loads
 * better-sqlite3 through a host-ABI `nativeBinding` (cli/bridge/persistence.ts);
 * the plain constructor below would load the Electron-ABI build and throw, and
 * every `getDb()` caller — the fleet's task table among them — would degrade
 * to memory on the host that most needs its tasks to outlive a restart.
 * Null when that host closes it.
 */
export function adoptDb(db: Database.Database | null): void {
  dbInstance = db;
}

export function getDb(): Database.Database {
  if (dbInstance) return dbInstance;
  const dbPath = path.join(app.getPath('userData'), 'vellum.db');
  dbInstance = new Database(dbPath);
  dbInstance.pragma('journal_mode = WAL');
  dbInstance.pragma('foreign_keys = ON');
  migrate(dbInstance);
  // BEFORE the backup, which copies the file whole and keeps five of them:
  // the dev build carried 3.0 GB of backups beside a 601 MB live file for
  // 3.5 MB of data. Reclaiming after would have backed up the bloat.
  reclaimFreeSpace(dbInstance);
  backupIfDue(dbInstance, dbPath);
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

    -- Fleet history: background tasks survive an app restart so finished
    -- work (and its worktree branches) stays reviewable. agent handles and
    -- live output streams are runtime-only and never stored.
    CREATE TABLE IF NOT EXISTS background_tasks (
      id TEXT PRIMARY KEY,
      prompt TEXT NOT NULL,
      mode TEXT NOT NULL,
      status TEXT NOT NULL,
      worktree_path TEXT,
      branch TEXT,
      created_at INTEGER NOT NULL,
      started_at INTEGER,
      ended_at INTEGER,
      result TEXT,
      error TEXT,
      pr_url TEXT,
      recent_output TEXT NOT NULL DEFAULT '[]'
    );
    CREATE INDEX IF NOT EXISTS background_tasks_created ON background_tasks(created_at DESC);

    -- Renderer-only replay metadata: a tool's rich display, keyed by its
    -- tool_use_id under scope 'tool'. Deliberately OUTSIDE
    -- messages.content_blocks: that JSON is the canonical provider history
    -- and gets resent to the model verbatim — UI payloads must never leak
    -- into a prompt. (This comment also described a 'turn' scope holding
    -- VerifyResult[]; nothing ever wrote one and the single reader handles
    -- 'tool' alone, so the store's own union was narrowed to match.)
    CREATE TABLE IF NOT EXISTS ui_meta (
      chat_id TEXT NOT NULL,
      scope TEXT NOT NULL,
      key TEXT NOT NULL,
      payload TEXT NOT NULL,
      PRIMARY KEY (chat_id, scope, key)
    );

    -- WHOSE error a tool call answered with: 'fault' (the tool's own, or a
    -- call the model got wrong), 'exit' (the world answering), 'refusal'
    -- (the harness declining). Only errored calls get a row.
    --
    -- Its own table rather than a field on the tool_result block, which is
    -- canonical provider history and is resent verbatim, or a ui_meta scope,
    -- which is for the renderer. The reader is the archive miner: is_error
    -- alone made it report "8% failed" when at least eleven of thirty-six
    -- were the skill write-gate refusing and design_contrast reporting a
    -- count its own description calls the finding.
    CREATE TABLE IF NOT EXISTS tool_outcomes (
      chat_id TEXT NOT NULL,
      tool_use_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      PRIMARY KEY (chat_id, tool_use_id)
    );
  `);

  // Idempotent column add for databases created before `archived` existed.
  const chatCols = db.prepare(`PRAGMA table_info(chats)`).all() as Array<{ name: string }>;
  if (!chatCols.some((c) => c.name === 'archived')) {
    db.exec(`ALTER TABLE chats ADD COLUMN archived INTEGER NOT NULL DEFAULT 0`);
  }

  // Idempotent column add: background tasks gained a linked transcript chat.
  const bgCols = db.prepare(`PRAGMA table_info(background_tasks)`).all() as Array<{ name: string }>;
  if (bgCols.length > 0 && !bgCols.some((c) => c.name === 'chat_id')) {
    db.exec(`ALTER TABLE background_tasks ADD COLUMN chat_id TEXT`);
  }
  // ...and the pull request a `/fix-pr` task works on (background/pr-task.ts).
  if (bgCols.length > 0 && !bgCols.some((c) => c.name === 'pull_request')) {
    db.exec(`ALTER TABLE background_tasks ADD COLUMN pull_request INTEGER`);
  }
  // ...and what its checks said once it finished (TaskCheck as JSON).
  if (bgCols.length > 0 && !bgCols.some((c) => c.name === 'check_json')) {
    db.exec(`ALTER TABLE background_tasks ADD COLUMN check_json TEXT`);
  }
  // ...and best-of-N: which attempts belong together, the model each ran on,
  // and whether one was set aside.
  if (bgCols.length > 0 && !bgCols.some((c) => c.name === 'attempt_group')) {
    db.exec(`ALTER TABLE background_tasks ADD COLUMN attempt_group TEXT`);
  }
  if (bgCols.length > 0 && !bgCols.some((c) => c.name === 'model')) {
    db.exec(`ALTER TABLE background_tasks ADD COLUMN model TEXT`);
  }
  if (bgCols.length > 0 && !bgCols.some((c) => c.name === 'discarded')) {
    db.exec(`ALTER TABLE background_tasks ADD COLUMN discarded INTEGER`);
  }
  // ...and whether its work was merged or pushed, so a restart does not
  // bring every landed task back as waiting on the user.
  if (bgCols.length > 0 && !bgCols.some((c) => c.name === 'landed')) {
    db.exec(`ALTER TABLE background_tasks ADD COLUMN landed TEXT`);
  }
  // ...and its `done:` commands with their verdicts (AcceptanceResult[] as JSON).
  if (bgCols.length > 0 && !bgCols.some((c) => c.name === 'acceptance_json')) {
    db.exec(`ALTER TABLE background_tasks ADD COLUMN acceptance_json TEXT`);
  }
  // ...and the task plan step it is, so a restart keeps a plan's progress.
  if (bgCols.length > 0 && !bgCols.some((c) => c.name === 'plan_id')) {
    db.exec(`ALTER TABLE background_tasks ADD COLUMN plan_id TEXT`);
  }
  if (bgCols.length > 0 && !bgCols.some((c) => c.name === 'plan_node')) {
    db.exec(`ALTER TABLE background_tasks ADD COLUMN plan_node TEXT`);
  }
  // ...and the GitHub issue it was dispatched from, which its PR closes.
  if (bgCols.length > 0 && !bgCols.some((c) => c.name === 'issue')) {
    db.exec(`ALTER TABLE background_tasks ADD COLUMN issue INTEGER`);
  }
  // ...and what its agent spent (TaskUsage as JSON), so a restart keeps the bill.
  if (bgCols.length > 0 && !bgCols.some((c) => c.name === 'usage_json')) {
    db.exec(`ALTER TABLE background_tasks ADD COLUMN usage_json TEXT`);
  }
  // ...and the chat it was dispatched from, which shows it above its composer.
  if (bgCols.length > 0 && !bgCols.some((c) => c.name === 'origin_chat_id')) {
    db.exec(`ALTER TABLE background_tasks ADD COLUMN origin_chat_id TEXT`);
  }
  // ...and what its merge moved the branch from and to, so it can be undone.
  if (bgCols.length > 0 && !bgCols.some((c) => c.name === 'merge_json')) {
    db.exec(`ALTER TABLE background_tasks ADD COLUMN merge_json TEXT`);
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
