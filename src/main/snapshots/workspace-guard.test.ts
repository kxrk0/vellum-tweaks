import { it, expect, beforeEach, afterEach, vi } from 'vitest';

// The store puts its content-addressed blobs under userData.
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
 * A snapshot's manifest holds RELATIVE paths; restore resolves each one
 * against whatever root is bound at that moment. Undo is keyed by CHAT
 * (`undoOnce(activeChatId)`), the root is keyed by the WINDOW, and the two
 * disagree the moment a second project is opened with Ctrl+Shift+W — that
 * path moves the root and leaves the transcript, and `activeChatId`, alone.
 *
 * Restoring then writes project A's files into project B and deletes every
 * file of B that A's manifest does not list. That is destructive in a
 * repository the user never asked to touch, so the store refuses.
 */

let rootA: string;
let rootB: string;
let current: string;
let db: Database.Database;
let store: SnapshotStore;

function workspaceOverCurrent(): WorkspaceService {
  return {
    getAllFiles: async () =>
      current === rootA ? [{ path: 'a.ts' }] : [{ path: 'b.ts' }],
    getRoot: () => current,
    invalidateAllFilesCache: () => {},
  } as unknown as WorkspaceService;
}

beforeEach(() => {
  rootA = mkdtempSync(path.join(tmpdir(), 'vlm-snap-rootA-'));
  rootB = mkdtempSync(path.join(tmpdir(), 'vlm-snap-rootB-'));
  writeFileSync(path.join(rootA, 'a.ts'), 'export const a = 1;\n');
  writeFileSync(path.join(rootB, 'b.ts'), 'export const b = 1;\n');
  current = rootA;
  db = openMemoryDb();
  migrate(db);
  db.prepare(
    `INSERT INTO chats (id, workspace_id, title, created, updated) VALUES ('c1', 'w', 't', 0, 0)`
  ).run();
  store = new SnapshotStore(db, workspaceOverCurrent());
  store.setWorkspace(rootA);
});

afterEach(() => {
  db.close();
  rmSync(rootA, { recursive: true, force: true });
  rmSync(rootB, { recursive: true, force: true });
});

describeIfSqlite('snapshot restore is bound to the root it was captured in', () => {
  it('refuses to restore a snapshot into a different workspace', async () => {
    const snap = await store.capture('c1', 1);

    // The user switches folders; the chat — and its undo — stay put.
    current = rootB;
    store.setWorkspace(rootB);

    await expect(store.restore(snap.id)).rejects.toThrow(/belongs to/i);

    // Project B is untouched: its own file survives and A's does not appear.
    expect(readFileSync(path.join(rootB, 'b.ts'), 'utf8')).toBe('export const b = 1;\n');
    expect(existsSync(path.join(rootB, 'a.ts'))).toBe(false);
  });

  it('still restores inside the root it was captured in', async () => {
    const snap = await store.capture('c1', 1);
    writeFileSync(path.join(rootA, 'a.ts'), 'export const a = 2;\n');

    const r = await store.restore(snap.id);

    expect(r.restored).toBe(1);
    expect(readFileSync(path.join(rootA, 'a.ts'), 'utf8')).toBe('export const a = 1;\n');
  });

  it('allows a snapshot written before the root was recorded', async () => {
    // Rows captured by an older build carry no root. Refusing those would
    // break undo for every existing chat on the upgrade; the guard covers
    // every snapshot taken from here on.
    const snap = await store.capture('c1', 1);
    db.prepare(`UPDATE snapshots SET workspace_root = NULL WHERE id = ?`).run(snap.id);
    writeFileSync(path.join(rootA, 'a.ts'), 'export const a = 2;\n');

    await expect(store.restore(snap.id)).resolves.toMatchObject({ restored: 1 });
  });
});
