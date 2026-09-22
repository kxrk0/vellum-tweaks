import Database from 'better-sqlite3';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { app } from 'electron';
import type { WorkspaceService } from '../workspace/service';
import { sameWorkspaceRoot, workspaceMismatchMessage } from '@shared/workspace-root';
import type { RestoreOutcome } from '@shared/types';
import { orphanedHashes } from './blob-gc';
import { logger } from '../core/logger';

/**
 * What a snapshot marks.
 *  - 'turn'       — the per-iteration capture the agent takes after every
 *                   assistant turn. Indexed by agent-history length; backs
 *                   /undo, /redo and the conversation graph.
 *  - 'checkpoint' — taken just BEFORE a user message is processed and indexed
 *                   by that message's position in the timeline, so the UI can
 *                   offer "rewind to this point" against the exact state the
 *                   turn started from. The two index spaces are different and
 *                   must never be mixed — that mismatch is why the rewind
 *                   marker used to find nothing.
 */
export type SnapshotKind = 'turn' | 'checkpoint';

export interface Snapshot {
  id: string;
  chatId: string;
  turnIndex: number;
  kind: SnapshotKind;
  ts: number;
  /** Map of relative path → content hash (sha256). */
  manifest: Record<string, string>;
  /** Total bytes of the files this snapshot holds — the manifest's own
   *  size, not the disk this capture added. Content-addressing means a
   *  second snapshot of an unchanged tree costs nothing and is still that
   *  big. Files in `skipped` are not counted, because they are not in the
   *  manifest either. */
  size: number;
  /**
   * Paths the walk listed and the capture could not READ.
   *
   * They are not absences. `restore` deletes everything the manifest does not
   * hold, on the reasoning that such a file did not exist when the snapshot
   * was taken — false for these, and on Windows this is ordinary: a database
   * the app under development holds open, a log a dev server is writing, an
   * antivirus scan mid-file. Recorded so the restore can leave them alone.
   */
  skipped: string[];
  /**
   * The workspace root the manifest's relative paths were captured against.
   * `null` on rows written before this column existed — see `restore`.
   */
  workspaceRoot: string | null;
}

interface SnapshotRow {
  id: string;
  kind?: string;
  chat_id: string;
  turn_index: number;
  ts: number;
  manifest: string;
  size: number;
  workspace_root?: string | null;
  skipped?: string | null;
}

function parseSkipped(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((p): p is string => typeof p === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * The manifest, or null when this row cannot be read as one.
 *
 * `JSON.parse` succeeds on `"[]"` and `"7"` as readily as on a map, and the
 * manifest is a path→hash map: left as a `Record<string, string>`, `restore`
 * would walk nothing and then delete every file the map does not list. So the
 * shape is checked, not just the syntax.
 */
function readManifest(raw: string): Record<string, string> | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  for (const v of Object.values(parsed as Record<string, unknown>)) {
    if (typeof v !== 'string') return null;
  }
  return parsed as Record<string, string>;
}

/**
 * `null` when the row's manifest is unreadable. The two callers want
 * different things from that and must not share an answer: a LISTING drops it
 * and keeps the rest, the way `restore` already skips a blob it cannot read
 * "rather than aborting the whole rewind"; a caller asking for THIS snapshot
 * gets a throw that says so, because `null` there reaches `restore`'s own
 * `Snapshot ${id} not found`, and "it is gone" and "I cannot read it" send the
 * reader to different places.
 */
function rowToSnapshot(row: SnapshotRow): Snapshot | null {
  const manifest = readManifest(row.manifest);
  if (!manifest) return null;
  return {
    id: row.id,
    chatId: row.chat_id,
    turnIndex: row.turn_index,
    kind: row.kind === 'checkpoint' ? 'checkpoint' : 'turn',
    ts: row.ts,
    manifest,
    size: row.size,
    workspaceRoot: row.workspace_root ?? null,
    skipped: parseSkipped(row.skipped)
  };
}

export class SnapshotStore {
  private workspaceRoot: string | null = null;
  private readonly blobsDir: string;

  private readonly stmtInsert: Database.Statement;
  private readonly stmtListByChat: Database.Statement;
  private readonly stmtGetById: Database.Statement;
  private readonly stmtGetByChatTurn: Database.Statement;
  private readonly stmtDeleteOldest: Database.Statement;
  private readonly stmtCountByChat: Database.Statement;
  private readonly stmtOldestRowsByChat: Database.Statement;
  private readonly stmtAllManifests: Database.Statement;

  constructor(
    private readonly db: Database.Database,
    private readonly workspace: WorkspaceService
  ) {
    this.blobsDir = path.join(app.getPath('userData'), 'snapshots', 'blobs');

    db.exec(`
      CREATE TABLE IF NOT EXISTS snapshots (
        id TEXT PRIMARY KEY,
        chat_id TEXT NOT NULL,
        turn_index INTEGER NOT NULL,
        ts INTEGER NOT NULL,
        manifest TEXT NOT NULL,
        size INTEGER NOT NULL,
        FOREIGN KEY (chat_id) REFERENCES chats(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS snapshots_chat_turn ON snapshots(chat_id, turn_index);
    `);

    // Idempotent migration — existing rows are per-turn captures.
    const cols = db.prepare(`PRAGMA table_info(snapshots)`).all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === 'kind')) {
      db.exec(`ALTER TABLE snapshots ADD COLUMN kind TEXT NOT NULL DEFAULT 'turn'`);
    }
    // Nullable on purpose: existing rows genuinely do not know their root, and
    // that is a different fact from "captured in no folder".
    if (!cols.some((c) => c.name === 'workspace_root')) {
      db.exec(`ALTER TABLE snapshots ADD COLUMN workspace_root TEXT`);
    }
    // JSON array; absent on rows written before it existed, which read as
    // "nothing was skipped" — the behaviour those rows were captured under.
    if (!cols.some((c) => c.name === 'skipped')) {
      db.exec(`ALTER TABLE snapshots ADD COLUMN skipped TEXT`);
    }

    this.stmtInsert = db.prepare(`
      INSERT INTO snapshots (id, chat_id, turn_index, kind, ts, manifest, size, workspace_root, skipped)
      VALUES (@id, @chatId, @turnIndex, @kind, @ts, @manifest, @size, @workspaceRoot, @skipped)
    `);

    // Chronological, for the same reason the eviction is: `turn_index` is two
    // scales, so ordering by it puts every checkpoint before every turn
    // capture once they diverge. `/snapshots` is the one surface that prints
    // this list and a user reads it to choose a rewind target, so it showed
    // the session in two blocks rather than in the order it happened.
    // `undo-redo.ts` was never affected — its `timeline()` re-sorts by `ts`.
    this.stmtListByChat = db.prepare(
      `SELECT * FROM snapshots WHERE chat_id = ? ORDER BY ts ASC, rowid ASC`
    );

    this.stmtGetById = db.prepare(`SELECT * FROM snapshots WHERE id = ?`);

    // (chat, index, kind) is not unique, so `LIMIT 1` alone asked SQLite to
    // choose — and it chose the first row it reached, the OLDEST. A checkpoint
    // is indexed by a POSITION in the timeline, and the timeline is truncated
    // by RewindTo, EditAndResubmit and /undo: rewind to message 1, send
    // another, and that message is at position 1 again under a second
    // checkpoint row. Its one caller is the checkpoint rewind, so going back
    // to a point twice restored the tree from before a message that is no
    // longer there. The newest row for the key is the one the current
    // timeline means. `turn` rows collide for a different reason — the
    // compactor replaces the history with a summary, so `history.length`
    // drops and later captures reuse indices — and nothing reads those by
    // index today, which is luck rather than design.
    this.stmtGetByChatTurn = db.prepare(
      `SELECT * FROM snapshots WHERE chat_id = ? AND turn_index = ? AND kind = ?
        ORDER BY ts DESC, rowid DESC LIMIT 1`
    );

    this.stmtCountByChat = db.prepare(
      `SELECT COUNT(*) AS cnt FROM snapshots WHERE chat_id = ?`
    );

    // Oldest means OLDEST, and `turn_index` cannot say which that is: a
    // `turn` row is stamped with the agent history's length and a
    // `checkpoint` with the count of authored user messages — two scales,
    // as `SnapshotKind` above says, and history grows two or three times
    // faster. Ordered by that index, the cap ate whichever kind counts
    // more slowly: simulated over thirty messages at a cap of twenty,
    // EVERY checkpoint was evicted, the newest included, while turn
    // captures from twenty-five turns earlier survived — so "rewind to
    // this point" on the message just sent found nothing. `ts` is the age
    // the row already carries; `rowid` breaks a same-millisecond tie on
    // insertion order, which is the truest reading of which came first.
    this.stmtOldestRowsByChat = db.prepare(
      `SELECT id, manifest FROM snapshots WHERE chat_id = ? ORDER BY ts ASC, rowid ASC LIMIT ?`
    );

    this.stmtAllManifests = db.prepare(`SELECT manifest FROM snapshots`);

    this.stmtDeleteOldest = db.prepare(`DELETE FROM snapshots WHERE id = ?`);
  }

  setWorkspace(root: string | null): void {
    this.workspaceRoot = root;
  }

  /** Capture current workspace state, write blobs (CAS), record manifest. */
  async capture(chatId: string, turnIndex: number, kind: SnapshotKind = 'turn'): Promise<Snapshot> {
    const root = this.workspaceRoot;
    if (!root) {
      throw new Error('SnapshotStore: no workspace root set');
    }

    const files = await this.workspace.getAllFiles();
    const manifest: Record<string, string> = {};
    let size = 0;

    await fs.mkdir(this.blobsDir, { recursive: true });

    const skipped: string[] = [];

    for (const entry of files) {
      let content: Buffer;
      try {
        content = await fs.readFile(path.join(root, entry.path));
      } catch {
        // Listed by the walk, unreadable right now. Remembered rather than
        // forgotten: restore deletes what the manifest lacks, and this file
        // is on disk.
        skipped.push(entry.path);
        continue;
      }

      const hash = crypto.createHash('sha256').update(content).digest('hex');
      manifest[entry.path] = hash;
      // Every file the snapshot HOLDS, not just the ones this capture
      // happened to pay for. Counted in the write branch, the first capture
      // of a tree reported its size and every capture after it reported
      // almost nothing — an unchanged tree reported exactly 0, because
      // content-addressed blobs were already on disk. Measured on this
      // repository: 1,392 files, 11.4 MB cold and 0 bytes warm. The one
      // reader is a LIST, `/snapshots`, where `0.0 KB` beside a capture of a
      // whole project reads as an empty snapshot rather than a cheap one.
      size += content.byteLength;

      const blobPath = this.blobPath(hash);
      try {
        await fs.access(blobPath);
      } catch {
        // Blob doesn't exist — write it.
        await fs.mkdir(path.dirname(blobPath), { recursive: true });
        await fs.writeFile(blobPath, content);
      }
    }

    const id = crypto.randomUUID();
    const ts = Date.now();

    this.stmtInsert.run({
      id,
      chatId,
      turnIndex,
      kind,
      ts,
      manifest: JSON.stringify(manifest),
      size,
      workspaceRoot: root,
      skipped: skipped.length > 0 ? JSON.stringify(skipped) : null
    });

    if (skipped.length > 0) {
      logger.warn(
        `[snapshots] ${skipped.length} file(s) could not be read at capture and are excluded from this snapshot: ${skipped.slice(0, 5).join(', ')}${skipped.length > 5 ? ', …' : ''}`
      );
    }

    return { id, chatId, turnIndex, kind, ts, manifest, size, workspaceRoot: root, skipped };
  }

  list(chatId: string): Snapshot[] {
    const rows = this.stmtListByChat.all(chatId) as SnapshotRow[];
    const out: Snapshot[] = [];
    let unreadable = 0;
    for (const row of rows) {
      const snap = rowToSnapshot(row);
      if (snap) out.push(snap);
      else unreadable++;
    }
    if (unreadable > 0) {
      // Loud once per listing, not per row: this is the only place that knows
      // some rewind points are missing from the list a user chooses from.
      logger.warn(
        `[snapshots] ${unreadable} row(s) for chat ${chatId} have an unreadable manifest and are not listed`
      );
    }
    return out;
  }

  /** Throws when the row is there and cannot be read — see `rowToSnapshot`. */
  private oneOrThrow(row: SnapshotRow | undefined): Snapshot | null {
    if (!row) return null;
    const snap = rowToSnapshot(row);
    if (!snap) {
      throw new Error(
        `Snapshot ${row.id} has an unreadable manifest — it cannot be restored. ` +
          `The row is present; its stored file list is corrupt.`
      );
    }
    return snap;
  }

  get(id: string): Snapshot | null {
    return this.oneOrThrow(this.stmtGetById.get(id) as SnapshotRow | undefined);
  }

  getByTurn(chatId: string, turnIndex: number, kind: SnapshotKind = 'turn'): Snapshot | null {
    return this.oneOrThrow(
      this.stmtGetByChatTurn.get(chatId, turnIndex, kind) as SnapshotRow | undefined
    );
  }

  /** Restore workspace files to a snapshot. Returns count of files changed. */
  async restore(snapshotId: string): Promise<RestoreOutcome> {
    const snapshot = this.get(snapshotId);
    if (!snapshot) throw new Error(`Snapshot ${snapshotId} not found`);

    const root = this.workspaceRoot;
    if (!root) throw new Error('SnapshotStore: no workspace root set');

    // The manifest is relative paths; this is where they get a root. Undo is
    // keyed by chat and the root is keyed by the window, so opening another
    // project (Ctrl+Shift+W, a deep link, /workspace) while the transcript
    // stays put aims the next restore at the wrong repository — writing one
    // project's files into another and deleting everything the manifest does
    // not list. Rows from before this column know no root; they are allowed,
    // because refusing them would break undo for every chat that predates the
    // upgrade, and every capture from here on carries one.
    if (snapshot.workspaceRoot && !sameWorkspaceRoot(snapshot.workspaceRoot, root)) {
      throw new Error(workspaceMismatchMessage(snapshot.workspaceRoot, root));
    }

    // Walk current disk state.
    const currentFiles = await this.workspace.getAllFiles();
    const currentPaths = new Set(currentFiles.map((f) => f.path));

    let restored = 0;
    let deleted = 0;
    let missing = 0;
    const unwritable: string[] = [];
    // What the capture could not read is not what the capture did not have.
    const untouchable = new Set(snapshot.skipped);

    // Restore or write each file in the manifest.
    for (const [relPath, hash] of Object.entries(snapshot.manifest)) {
      const absPath = path.join(root, relPath);
      let needsWrite = true;

      try {
        const current = await fs.readFile(absPath);
        const currentHash = crypto.createHash('sha256').update(current).digest('hex');
        if (currentHash === hash) needsWrite = false;
      } catch {
        // File doesn't exist — needs write.
      }

      if (needsWrite) {
        // Tolerate a missing blob (manual cleanup / disk error / a GC that
        // raced an in-flight capture): skip just that file rather than
        // aborting the whole rewind and losing every other file's restore.
        let blob: Buffer;
        try {
          blob = await fs.readFile(this.blobPath(hash));
        } catch {
          missing++;
          continue;
        }
        // The same rule as the blob above, for the other end of the copy:
        // one path the workspace will not take must not cost every other
        // path its restore. A file that has since become a directory, a
        // parent that is now a file, a handle something else holds open —
        // all three threw out of the rewind with a raw errno, part way
        // through, leaving the tree between two turns.
        try {
          await fs.mkdir(path.dirname(absPath), { recursive: true });
          await fs.writeFile(absPath, blob);
        } catch {
          unwritable.push(relPath);
          continue;
        }
        restored++;
      }
    }

    // Delete files that exist now but weren't in the snapshot. hasOwnProperty
    // (not `in`) so a file literally named `constructor`/`__proto__` isn't
    // treated as present via the prototype chain and wrongly kept.
    for (const relPath of currentPaths) {
      if (untouchable.has(relPath)) continue;
      if (!Object.prototype.hasOwnProperty.call(snapshot.manifest, relPath)) {
        const absPath = path.join(root, relPath);
        try {
          await fs.rm(absPath, { force: true });
          deleted++;
        } catch {
          // Best-effort.
        }
      }
    }

    // Invalidate cache so subsequent reads reflect the restored state.
    this.workspace.invalidateAllFilesCache();

    // Every restore path funnels through here (IPC /undo//restore, the
    // rewind_to_turn + branch_from_turn tools) — notify listeners so agent
    // read-state and other caches can invalidate in one place.
    for (const cb of this.restoreListeners) {
      try { cb(); } catch { /* a listener must never break the restore */ }
    }

    if (unwritable.length > 0) {
      logger.warn(
        `[snapshots] ${unwritable.length} file(s) could not be written back and are still at their current content: ${unwritable.slice(0, 5).join(', ')}${unwritable.length > 5 ? ', …' : ''}`
      );
    }

    return {
      restored,
      deleted,
      missing,
      skipped: untouchable.size,
      failed: unwritable.length
    };
  }

  private restoreListeners: Array<() => void> = [];

  /** Register a callback fired after every successful restore. */
  onRestore(cb: () => void): void {
    this.restoreListeners.push(cb);
  }

  /** Compare two snapshots, return per-file change list. */
  compare(
    a: string,
    b: string
  ): { path: string; change: 'added' | 'modified' | 'deleted' | 'renamed' }[] {
    const snapA = this.get(a);
    const snapB = this.get(b);
    if (!snapA) throw new Error(`Snapshot ${a} not found`);
    if (!snapB) throw new Error(`Snapshot ${b} not found`);

    const result: { path: string; change: 'added' | 'modified' | 'deleted' | 'renamed' }[] = [];

    // Files in B not in A → added; files with different hash → modified.
    for (const [relPath, hashB] of Object.entries(snapB.manifest)) {
      const hashA = snapA.manifest[relPath];
      if (hashA === undefined) {
        result.push({ path: relPath, change: 'added' });
      } else if (hashA !== hashB) {
        result.push({ path: relPath, change: 'modified' });
      }
    }

    // Files in A not in B → deleted.
    for (const relPath of Object.keys(snapA.manifest)) {
      if (!Object.prototype.hasOwnProperty.call(snapB.manifest, relPath)) {
        result.push({ path: relPath, change: 'deleted' });
      }
    }

    return result;
  }

  /**
   * Cap at N snapshots per chat — drops oldest by turn_index AND garbage-
   * collects the content-addressed blobs those dropped snapshots referenced
   * but no surviving snapshot still does. Without the GC the blobs dir grew
   * unbounded: every turn captures a snapshot, the 50-cap drops the oldest, and
   * its blobs leaked on disk forever.
   */
  enforceLimit(chatId: string, max: number): void {
    const row = this.stmtCountByChat.get(chatId) as { cnt: number };
    const excess = row.cnt - max;
    if (excess <= 0) return;

    const oldest = this.stmtOldestRowsByChat.all(chatId, excess) as {
      id: string;
      manifest: string;
    }[];

    // Hashes referenced by the snapshots we're about to drop.
    const candidates = new Set<string>();
    for (const r of oldest) {
      try {
        for (const h of Object.values(JSON.parse(r.manifest) as Record<string, string>)) {
          candidates.add(h);
        }
      } catch {
        // Corrupt manifest — nothing to collect from it.
      }
    }

    const del = this.db.transaction((rows: { id: string }[]) => {
      for (const { id } of rows) {
        this.stmtDeleteOldest.run(id);
      }
    });
    del(oldest);

    // GC after the rows are gone so the reference scan sees only survivors.
    // Fire-and-forget: a failed blob unlink must never fail the cap. Blobs are
    // shared (CAS) across chats, so the scan checks every remaining manifest.
    void this.gcBlobs(candidates);
  }

  /**
   * Purge every snapshot of a chat and garbage-collect the blobs they alone
   * referenced. Call this BEFORE the chat row is deleted: the `chats` →
   * `snapshots` FOREIGN KEY cascade removes the snapshot ROWS but never the
   * content-addressed blobs on disk, so deleting a chat used to leak all of its
   * snapshot blobs forever (same class as the per-turn cap leak enforceLimit
   * fixed). Blobs are shared (CAS) across chats, so the GC scan checks every
   * surviving manifest before removing anything.
   */
  purgeChat(chatId: string): void {
    const rows = this.stmtListByChat.all(chatId) as SnapshotRow[];
    if (rows.length === 0) return;

    const candidates = new Set<string>();
    for (const r of rows) {
      try {
        for (const h of Object.values(JSON.parse(r.manifest) as Record<string, string>)) {
          candidates.add(h);
        }
      } catch {
        // Corrupt manifest — nothing to collect from it.
      }
    }

    const del = this.db.transaction((ids: string[]) => {
      for (const id of ids) this.stmtDeleteOldest.run(id);
    });
    del(rows.map((r) => r.id));

    // GC after the rows are gone so the reference scan sees only survivors.
    void this.gcBlobs(candidates);
  }

  private async gcBlobs(candidates: Set<string>): Promise<void> {
    if (candidates.size === 0) return;
    const rows = this.stmtAllManifests.all() as { manifest: string }[];
    const manifests = rows.map((r) => {
      try {
        return JSON.parse(r.manifest) as Record<string, string>;
      } catch {
        return {};
      }
    });
    const orphans = orphanedHashes(candidates, manifests);
    await Promise.all(
      orphans.map((h) => fs.rm(this.blobPath(h), { force: true }).catch(() => {}))
    );
  }

  // ── Private helpers ──────────────────────────────────────────────────────────

  private blobPath(hash: string): string {
    return path.join(this.blobsDir, hash.slice(0, 2), hash);
  }
}
