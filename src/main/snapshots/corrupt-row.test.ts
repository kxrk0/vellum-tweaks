import { it, expect, beforeEach, afterEach, vi } from 'vitest';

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
 * One unreadable row took every rewind point with it.
 *
 * `rowToSnapshot` did `JSON.parse(row.manifest)` unguarded, and `list()` maps
 * EVERY row through it — so a single corrupt manifest threw out of the whole
 * listing. On the CLI that lands in `listSnapshots`'s `catch { return [] }`
 * and prints as no snapshots at all; on the desktop the IPC call rejects with
 * a parse message that names nothing.
 *
 * This store already learned the rule one method down. `restore` skips a blob
 * it cannot read "rather than aborting the whole rewind and losing every other
 * file's restore" — the same sentence applies to a row it cannot read, and the
 * listing is what a user reads to choose a rewind target.
 *
 * The two questions are NOT the same, though, and answering them the same way
 * would be the collapse this fix is about:
 *
 *   - `list` is "what can I go back to". A row it cannot read is not an
 *     option, and the others still are.
 *   - `get` is "go back to THIS one". Answering `null` would reach
 *     `restore`'s own `Snapshot ${id} not found`, which is a lie — it is
 *     there and it cannot be read, and those need different fixes from the
 *     person reading the message.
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
  root = mkdtempSync(path.join(tmpdir(), 'vlm-snap-corrupt-'));
  writeFileSync(path.join(root, 'a.ts'), 'export const a = 1;\n');
  db = openMemoryDb();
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

/** Break one row's manifest the way a truncated write or a hand edit would. */
function corrupt(id: string, manifest = '{"a.ts": "deadbe'): void {
  db.prepare('UPDATE snapshots SET manifest = ? WHERE id = ?').run(manifest, id);
}

describeIfSqlite('a snapshot row that cannot be read', () => {
  it('does not take the rest of the list with it', async () => {
    const first = await store.capture('c1', 1, 'checkpoint');
    await store.capture('c1', 2, 'checkpoint');
    await store.capture('c1', 3, 'checkpoint');
    corrupt(first.id);

    const left = store.list('c1').map((s) => s.turnIndex).sort((a, b) => a - b);
    expect(left).toEqual([2, 3]);
  });

  it('and a manifest that parses but is not an object is unreadable too', async () => {
    // `JSON.parse` succeeds on `"[]"` and `"7"`; the manifest is a path→hash
    // map and neither is one. Left as a `Record<string, string>`, `restore`
    // would walk nothing and delete every file the map does not list.
    const a = await store.capture('c1', 1, 'checkpoint');
    await store.capture('c1', 2, 'checkpoint');
    corrupt(a.id, '[]');
    expect(store.list('c1').map((s) => s.turnIndex)).toEqual([2]);
  });

  it('and so is one whose values are not blob hashes', async () => {
    // The map is path → content hash, and every value is looked up as one.
    // A number there is not a hash that is missing, it is not a hash — and
    // `restore` would carry it into a blob path before finding out.
    const a = await store.capture('c1', 1, 'checkpoint');
    await store.capture('c1', 2, 'checkpoint');
    corrupt(a.id, JSON.stringify({ 'a.ts': 7 }));
    expect(store.list('c1').map((s) => s.turnIndex)).toEqual([2]);
  });

  it('but asking for THAT one says it cannot be read, not that it is missing', async () => {
    const a = await store.capture('c1', 1, 'checkpoint');
    corrupt(a.id);
    expect(() => store.get(a.id)).toThrow(/manifest/i);
    // And the id is in the message, because "a snapshot" is not actionable.
    expect(() => store.get(a.id)).toThrow(new RegExp(a.id));
  });

  it('and so does getByTurn, which is what a rewind-to-here resolves through', async () => {
    const a = await store.capture('c1', 7, 'checkpoint');
    corrupt(a.id);
    expect(() => store.getByTurn('c1', 7, 'checkpoint')).toThrow(/manifest/i);
  });

  it('a row that simply is not there is still null, not a throw', async () => {
    expect(store.get('nope')).toBeNull();
    expect(store.getByTurn('c1', 99, 'checkpoint')).toBeNull();
  });

  it('and a healthy list is unchanged by any of it', async () => {
    await store.capture('c1', 1, 'checkpoint');
    await store.capture('c1', 2, 'checkpoint');
    expect(store.list('c1')).toHaveLength(2);
    expect(store.list('c1')[0]!.manifest).toHaveProperty('a.ts');
  });
});
