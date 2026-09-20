import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

vi.mock('electron', () => ({
  app: { getPath: () => userData },
}));

import type Database from 'better-sqlite3';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { SnapshotStore } from './store';
import type { WorkspaceService } from '../workspace/service';
import { openMemoryDb, describeIfSqlite } from '../persistence/test-sqlite';
import { migrate } from '../persistence/db';

/**
 * `size` is how big the snapshot is, not how much disk it happened to add.
 *
 * Blobs are content-addressed, so `capture` writes a blob only when that
 * exact content is not already on disk — and it was counting bytes only in
 * that branch. The FIRST capture of a tree therefore reported the tree's
 * size and every capture after it reported nearly nothing; an unchanged tree
 * reported exactly 0. Measured through the real store on this repository:
 * 1,392 files, cold 11.4 MB, warm 0 bytes.
 *
 * There is exactly one reader, and it is a list: `/snapshots` prints
 * `${(s.size / 1024).toFixed(1)} KB` per row. So a user scanning for a
 * snapshot to rewind to saw `0.0 KB` beside a capture holding their whole
 * project, which reads as an empty snapshot rather than as a cheap one.
 *
 * That went from rare to constant when the REPL's agent started capturing
 * every turn: before, a snapshot only existed if someone typed `/snapshot`,
 * and the first one they took was the one with a real number.
 *
 * The two field docs disagreed about which number it was — the store said
 * "bytes consumed by manifest's blobs", the shared DTO said "bytes consumed
 * by new blobs written for this snapshot". The store's reading is the one a
 * list wants, and is now what both say.
 */

let userData: string;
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
  userData = mkdtempSync(path.join(tmpdir(), 'vlm-snap-size-ud-'));
  root = mkdtempSync(path.join(tmpdir(), 'vlm-snap-size-'));
  db = openMemoryDb();
  migrate(db);
  db.prepare(
    `INSERT INTO chats (id, workspace_id, title, created, updated) VALUES ('c1','w','t',0,0)`
  ).run();
  store = new SnapshotStore(db, workspaceOver());
  store.setWorkspace(root);
});

afterEach(() => {
  db.close();
  rmSync(root, { recursive: true, force: true });
  rmSync(userData, { recursive: true, force: true });
});

describeIfSqlite('what a snapshot reports as its size', () => {
  it('is the same for an unchanged tree, capture after capture', async () => {
    writeFileSync(path.join(root, 'a.ts'), 'x'.repeat(1000));
    writeFileSync(path.join(root, 'b.ts'), 'y'.repeat(500));
    listed = ['a.ts', 'b.ts'];

    const first = await store.capture('c1', 0);
    const second = await store.capture('c1', 1);

    expect(first.size).toBe(1500);
    expect(second.size, 'the second capture of the same tree reported nothing').toBe(1500);
  });

  it('follows the tree when it grows', async () => {
    writeFileSync(path.join(root, 'a.ts'), 'x'.repeat(1000));
    listed = ['a.ts'];
    const before = await store.capture('c1', 0);

    writeFileSync(path.join(root, 'b.ts'), 'y'.repeat(500));
    listed = ['a.ts', 'b.ts'];
    const after = await store.capture('c1', 1);

    expect(before.size).toBe(1000);
    expect(after.size).toBe(1500);
  });

  it('counts a file shared with another snapshot, not just new ones', async () => {
    // Content-addressing is a storage detail. Two snapshots holding the same
    // file are both that big; only one of them paid for the bytes.
    writeFileSync(path.join(root, 'a.ts'), 'x'.repeat(800));
    listed = ['a.ts'];
    await store.capture('c1', 0);
    const second = await store.capture('c1', 1);
    expect(second.size).toBe(800);
  });

  it('a file the capture could not read is not counted', async () => {
    // It is not in the manifest either — the snapshot genuinely does not hold
    // it, and `restore` leaves it alone for exactly that reason.
    writeFileSync(path.join(root, 'a.ts'), 'x'.repeat(200));
    listed = ['a.ts', 'gone.ts'];
    const snap = await store.capture('c1', 0);
    expect(snap.skipped).toEqual(['gone.ts']);
    expect(snap.size).toBe(200);
  });

  it('is the byte length, not the character count', async () => {
    // The count is over the Buffer — for which `.length` IS the byte length
    // — so this cannot fail while the content is read without an encoding.
    // It is here to pin that: a future readFile(path, 'utf-8') would make
    // `.length` the CHARACTER count, and a Turkish or Japanese project would
    // quietly under-report its own size.
    const text = 'ş'.repeat(100);
    writeFileSync(path.join(root, 'a.ts'), text, 'utf-8');
    listed = ['a.ts'];
    expect((await store.capture('c1', 0)).size).toBe(Buffer.byteLength(text, 'utf-8'));
  });

  it('an empty workspace is zero, and that is a real zero', async () => {
    listed = [];
    expect((await store.capture('c1', 0)).size).toBe(0);
  });
});
