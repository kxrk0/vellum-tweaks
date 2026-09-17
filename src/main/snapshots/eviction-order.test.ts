import { it, expect, beforeEach, afterEach, vi } from 'vitest';

// The store puts its content-addressed blobs under userData.
vi.mock('electron', () => ({
  app: { getPath: () => process.env['TEMP'] ?? process.env['TMPDIR'] ?? '/tmp' },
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
 * `enforceLimit` evicts by `turn_index ASC`, regardless of kind.
 *
 * That is the whole reason a capture which is not a turn is stamped with
 * `Date.now()` — the convention `Snapshots.Capture` has always used. Stamp a
 * safety net with the index being rewound TO and it becomes the FIRST thing
 * dropped at the cap, and it lands on top of the undo/redo snapshot for that
 * turn besides, because `getByTurn` keys on (chat, index, kind).
 *
 * Written after exactly that mistake was made one commit earlier, in the
 * checkpoint rewind's own safety capture.
 */

let root: string;
let db: Database.Database;
let store: SnapshotStore;

function workspaceOver(dir: string): WorkspaceService {
  return {
    getAllFiles: async () => [{ path: 'a.ts' }],
    getRoot: () => dir,
  } as unknown as WorkspaceService;
}

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'vlm-snap-evict-'));
  writeFileSync(path.join(root, 'a.ts'), 'export const a = 1;\n');
  db = openMemoryDb();
  // The store prepares statements against `snapshots`, and a chat row has to
  // exist for the FOREIGN KEY.
  migrate(db);
  db.prepare(
    `INSERT INTO chats (id, workspace_id, title, created, updated) VALUES ('c1', 'w', 't', 0, 0)`
  ).run();
  store = new SnapshotStore(db, workspaceOver(root));
  store.setWorkspace(root);

});

afterEach(() => {
  db.close();
  rmSync(root, { recursive: true, force: true });
});

describeIfSqlite('snapshot eviction order', () => {
  it('drops the lowest turn index first, whatever kind it is', async () => {
    await store.capture('c1', 1, 'checkpoint');
    await store.capture('c1', 2, 'checkpoint');
    await store.capture('c1', 3, 'checkpoint');

    store.enforceLimit('c1', 2);

    const left = store.list('c1').map((s) => s.turnIndex).sort((a, b) => a - b);
    expect(left).toEqual([2, 3]);
  });

  it('keeps a Date.now()-stamped capture, which is why the convention exists', async () => {
    // A safety net stamped with the target's index would be evicted before the
    // checkpoints it exists to protect against.
    await store.capture('c1', 1, 'checkpoint');
    await store.capture('c1', 2, 'checkpoint');
    const net = await store.capture('c1', Date.now(), 'turn');

    store.enforceLimit('c1', 1);

    expect(store.list('c1').map((s) => s.id)).toEqual([net.id]);
  });

  it('a capture stamped with the target index would be the first to go', async () => {
    // The bug, written down: this is what stamping the net with `userTurnIndex`
    // produced — the net dropped and the checkpoints kept.
    const net = await store.capture('c1', 1, 'turn');
    await store.capture('c1', 5, 'checkpoint');
    await store.capture('c1', 9, 'checkpoint');

    store.enforceLimit('c1', 2);

    expect(store.list('c1').map((s) => s.id)).not.toContain(net.id);
  });

  it('getByTurn keys on kind, so two snapshots can share an index', async () => {
    // Which is the other half: a net stamped with the target's index sits
    // beside the checkpoint there, and `kind` is the only thing telling them
    // apart.
    const check = await store.capture('c1', 4, 'checkpoint');
    const turn = await store.capture('c1', 4, 'turn');
    expect(store.getByTurn('c1', 4, 'checkpoint')?.id).toBe(check.id);
    expect(store.getByTurn('c1', 4, 'turn')?.id).toBe(turn.id);
  });
});
