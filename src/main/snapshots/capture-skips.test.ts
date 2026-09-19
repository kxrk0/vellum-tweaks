import { it, expect, beforeEach, afterEach, vi } from 'vitest';

vi.mock('electron', () => ({
  app: { getPath: () => process.env['TEMP'] ?? process.env['TMPDIR'] ?? '/tmp' },
}));
import type Database from 'better-sqlite3';
import { mkdtempSync, rmSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { SnapshotStore } from './store';
import type { WorkspaceService } from '../workspace/service';
import { openMemoryDb, describeIfSqlite } from '../persistence/test-sqlite';
import { migrate } from '../persistence/db';

/**
 * A file the capture could not READ is not a file that was not THERE.
 *
 * `capture` skipped an unreadable file with a bare `continue` — no counter, no
 * log, no field on the snapshot. `restore` then walks the tree and deletes
 * everything that is not in the manifest, on the reasoning that a file absent
 * from the manifest did not exist when the snapshot was taken. For a skipped
 * file that reasoning is false, and the file is deleted.
 *
 * On Windows, which is the platform here, this is ordinary: a SQLite file the
 * app under development holds open, a log a dev server is writing, an
 * antivirus scan mid-file — `readFile` throws EBUSY and the file is dropped.
 */

let root: string;
let db: Database.Database;
let store: SnapshotStore;
let listed: string[] = [];

function workspaceOver(): WorkspaceService {
  return {
    getAllFiles: async () => listed.map((p) => ({ path: p })),
    getRoot: () => root,
    invalidateAllFilesCache: () => {},
  } as unknown as WorkspaceService;
}

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'vlm-snap-skip-'));
  writeFileSync(path.join(root, 'a.ts'), 'export const a = 1;\n');
  // Listed by the walk, unreadable when the capture reaches it.
  listed = ['a.ts', 'locked.db'];
  db = openMemoryDb();
  migrate(db);
  db.prepare(
    `INSERT INTO chats (id, workspace_id, title, created, updated) VALUES ('c1', 'w', 't', 0, 0)`
  ).run();
  store = new SnapshotStore(db, workspaceOver());
  store.setWorkspace(root);
});

afterEach(() => {
  db.close();
  rmSync(root, { recursive: true, force: true });
});

describeIfSqlite('a snapshot that could not read everything', () => {
  it('does not delete on restore what it could not capture', async () => {
    const snap = await store.capture('c1', 1);
    expect(snap.skipped).toEqual(['locked.db']);

    // The file was there all along — the capture just could not open it.
    writeFileSync(path.join(root, 'locked.db'), 'user data');
    writeFileSync(path.join(root, 'a.ts'), 'export const a = 2;\n');

    const r = await store.restore(snap.id);

    expect(readFileSync(path.join(root, 'a.ts'), 'utf8')).toBe('export const a = 1;\n');
    expect(existsSync(path.join(root, 'locked.db'))).toBe(true);
    expect(readFileSync(path.join(root, 'locked.db'), 'utf8')).toBe('user data');
    expect(r.skipped).toBe(1);
  });

  it('still deletes a file the snapshot genuinely did not have', async () => {
    const snap = await store.capture('c1', 1);

    writeFileSync(path.join(root, 'new.ts'), 'added after');
    listed = ['a.ts', 'locked.db', 'new.ts'];

    const r = await store.restore(snap.id);

    expect(existsSync(path.join(root, 'new.ts'))).toBe(false);
    expect(r.deleted).toBe(1);
  });

  it('says nothing was skipped when nothing was', async () => {
    listed = ['a.ts'];
    const snap = await store.capture('c1', 1);
    expect(snap.skipped).toEqual([]);
    const r = await store.restore(snap.id);
    expect(r.skipped).toBe(0);
  });
});
