import { describe, it, expect, vi } from 'vitest';

// The real SnapshotStore puts its content-addressed blobs under userData.
vi.mock('electron', () => ({
  app: { getPath: () => process.env['TEMP'] ?? process.env['TMPDIR'] ?? '/tmp' },
}));
import { buildSessionReader } from '../../main/tools/session-reader';
import { sessionsTool } from '../../main/tools/sessions-tool';
import type { SessionControl, ToolContext } from '../../main/tools/types';
import { cliSessionRemove } from './session-remove';
import { beforeEach, afterEach } from 'vitest';
import type Database from 'better-sqlite3';
import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import nodePath from 'node:path';
import { ChatPersistence } from '../../main/persistence/chat-store';
import { SnapshotStore } from '../../main/snapshots/store';
import type { WorkspaceService } from '../../main/workspace/service';
import { openMemoryDb, describeIfSqlite } from '../../main/persistence/test-sqlite';
import { migrate } from '../../main/persistence/db';

const rows = [
  { id: 'aaaa1111', title: 'Survey the repo', updated: 2, workspaceId: 'w1', messageCount: 9 },
  { id: 'bbbb2222', title: 'A greeting', updated: 1, workspaceId: null, messageCount: 3 },
];

function persistence(): {
  listAllChats: () => typeof rows;
  loadHistory: () => [];
  searchChats: () => [];
  deleteChat: (id: string) => void;
  deleted: string[];
} {
  const deleted: string[] = [];
  return {
    listAllChats: () => rows,
    loadHistory: () => [],
    searchChats: () => [],
    deleteChat: (id: string) => void deleted.push(id),
    deleted,
  };
}

const ctx = (sessions: SessionControl): ToolContext => ({ sessions }) as unknown as ToolContext;

describe('the CLI can delete a session, the way the app deletes one', () => {
  /**
   * `buildSessionReader` answers `Omit<SessionControl, 'send' | 'remove'>` —
   * it says in its own TYPE that the two are the host's job — and the bridge
   * supplied only `send`. Nothing noticed because `agentDeps` is declared
   * `Record<string, unknown>` and the Agent constructor is cast to
   * `new (deps: unknown)`, so the compiler checked none of it.
   *
   * What the model met is the worst possible place to meet it: `delete`
   * refuses without `confirm: true`, so by the time this fires the user has
   * been asked and has said yes, every id has resolved, and the LAST line
   * throws `sessions.remove is not a function`.
   */
  it('used to throw at the last line, after the user had already confirmed', async () => {
    const p = persistence();
    const asShipped = {
      ...buildSessionReader({ persistence: p, current: () => 'bbbb2222' }),
      send: async () => ({ ok: false, queued: false, error: 'one session here' }),
    } as unknown as SessionControl;

    await expect(
      sessionsTool.execute({ action: 'delete', ids: ['aaaa'], confirm: true }, ctx(asShipped))
    ).rejects.toThrow(/remove is not a function/);
  });

  it('deletes the chat and purges its snapshot blobs first', async () => {
    const p = persistence();
    const order: string[] = [];
    const remove = cliSessionRemove({
      persistence: {
        deleteChat: (id) => {
          order.push(`delete:${id}`);
          p.deleteChat(id);
        },
      },
      snapshots: { purgeChat: (id) => void order.push(`purge:${id}`) },
      current: () => 'bbbb2222',
    });

    await expect(remove(['aaaa1111'])).resolves.toEqual({
      deleted: ['aaaa1111'],
      refused: [],
    });
    // The cascade frees ROWS; the content-addressed blobs on disk outlive it,
    // so purging after the delete leaves them orphaned forever.
    expect(order).toEqual(['purge:aaaa1111', 'delete:aaaa1111']);
  });

  it('refuses the session it is running in, by name', async () => {
    const remove = cliSessionRemove({
      persistence: { deleteChat: vi.fn() },
      snapshots: null,
      current: () => 'bbbb2222',
    });
    const out = await remove(['bbbb2222', 'aaaa1111']);
    expect(out.deleted).toEqual(['aaaa1111']);
    expect(out.refused).toEqual([{ id: 'bbbb2222', reason: 'this is the session you are in' }]);
  });

  it('refuses everything when the database never opened, rather than reporting a delete', async () => {
    // The CLI degrades to no persistence on a better-sqlite3 ABI mismatch.
    // `deleted: [id]` there would tell the model a chat is gone that is not.
    const remove = cliSessionRemove({ persistence: null, snapshots: null, current: () => null });
    const out = await remove(['aaaa1111']);
    expect(out.deleted).toEqual([]);
    expect(out.refused[0]?.reason).toMatch(/database/i);
  });

  it('deletes without a snapshot store, which is a host that captured none', async () => {
    const del = vi.fn();
    const remove = cliSessionRemove({
      persistence: { deleteChat: del },
      snapshots: null,
      current: () => null,
    });
    await expect(remove(['aaaa1111'])).resolves.toEqual({ deleted: ['aaaa1111'], refused: [] });
    expect(del).toHaveBeenCalledWith('aaaa1111');
  });

  it('answers through the real tool once it is wired, the whole way in', async () => {
    const p = persistence();
    const control = {
      ...buildSessionReader({ persistence: p, current: () => 'bbbb2222' }),
      send: async () => ({ ok: false, queued: false, error: 'one session here' }),
      remove: cliSessionRemove({
        persistence: { deleteChat: p.deleteChat },
        snapshots: null,
        current: () => 'bbbb2222',
      }),
    } satisfies SessionControl;

    const r = await sessionsTool.execute(
      { action: 'delete', ids: ['aaaa'], confirm: true },
      ctx(control)
    );
    expect(r.isError).toBeFalsy();
    expect(r.content).toContain('Deleted 1 session(s)');
    expect(p.deleted).toEqual(['aaaa1111']);
  });
});


/**
 * The same thing against the REAL pair, because a fake agreeing with itself
 * about the order proves nothing: the cascade is SQLite's and the blobs are
 * a directory. Five of the six survivors of the `cli-architecture` sweep were
 * the composition having no test of its own, which is the gap that keeps
 * recurring in this bridge.
 */
/** Where SnapshotStore actually puts one: sharded by the hash's first two
 *  characters, under the userData the electron mock above points at. */
function blobFile(hash: string): string {
  const base = process.env['TEMP'] ?? process.env['TMPDIR'] ?? '/tmp';
  return nodePath.join(base, 'snapshots', 'blobs', hash.slice(0, 2), hash);
}

describeIfSqlite('against the real ChatPersistence and SnapshotStore', () => {
  let root: string;
  let db: Database.Database;
  let chats: ChatPersistence;
  let snapshots: SnapshotStore;

  beforeEach(() => {
    root = mkdtempSync(nodePath.join(tmpdir(), 'vlm-sess-rm-'));
    writeFileSync(nodePath.join(root, 'a.ts'), 'export const a = 1;\n');
    db = openMemoryDb();
    migrate(db);
    chats = new ChatPersistence(db);
    snapshots = new SnapshotStore(db, {
      getAllFiles: async () => [{ path: 'a.ts' }],
      getRoot: () => root,
    } as unknown as WorkspaceService);
    snapshots.setWorkspace(root);
  });

  afterEach(() => {
    db.close();
    rmSync(root, { recursive: true, force: true });
  });

  it('takes the chat, its messages, its snapshot rows and its blobs', async () => {
    const chat = chats.createChat('w1', 'doomed');
    const keep = chats.createChat('w1', 'kept');
    chats.appendMessage(chat.id, 'user', [{ type: 'text', text: 'hello' }]);
    const snap = await snapshots.capture(chat.id, 1);
    const blob = Object.values(snap.manifest)[0];
    expect(blob).toBeTruthy();
    const blobPath = blobFile(blob!);
    expect(existsSync(blobPath)).toBe(true);

    const remove = cliSessionRemove({
      persistence: chats,
      snapshots,
      current: () => keep.id,
    });
    await expect(remove([chat.id])).resolves.toEqual({ deleted: [chat.id], refused: [] });

    expect(chats.listAllChats(50).map((c) => c.id)).toEqual([keep.id]);
    expect(snapshots.list(chat.id)).toEqual([]);
    expect(chats.loadHistory(chat.id)).toEqual([]);
    // The cascade frees ROWS. This is the half it cannot reach — and
    // `purgeChat` fires its blob GC with `void` and returns, so the disk
    // catches up after the call. Polled rather than slept: nothing here
    // knows how long a GC over every surviving manifest takes.
    // A CEILING, not a duration. `vi.waitFor` defaults to one second and
    // the GC walks every surviving manifest, so under a full parallel run
    // this failed about one run in three while passing alone — the lesson
    // `TerminalManager`'s settle window already carries. A generous
    // ceiling costs nothing when the event lands early, and the per-test
    // timeout stays the real bound.
    await vi.waitFor(() => expect(existsSync(blobPath)).toBe(false), { timeout: 10_000 });
  });

  it('keeps a blob another chat still references, which is why purge is a GC', async () => {
    const a = chats.createChat('w1', 'a');
    const b = chats.createChat('w1', 'b');
    const snapA = await snapshots.capture(a.id, 1);
    await snapshots.capture(b.id, 1);
    const shared = Object.values(snapA.manifest)[0]!;
    const blobPath = blobFile(shared);

    const remove = cliSessionRemove({ persistence: chats, snapshots, current: () => null });
    await remove([a.id]);

    expect(snapshots.list(b.id)).toHaveLength(1);
    expect(existsSync(blobPath)).toBe(true);
  });
});
