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
 * `enforceLimit` evicts the OLDEST, and these cases are how it learned to.
 *
 * It used to order by `turn_index ASC`, which cannot say which row is oldest
 * because the index is two different numbers: a `turn` row carries the agent
 * history's length, a `checkpoint` carries the count of authored user
 * messages. The cases below were written under that rule and still pass —
 * every capture in them happens in order, so age and index agree — but the
 * REASON two of them give is no longer the reason they pass. They are kept
 * for what they still pin, with the explanation corrected rather than the
 * assertion changed.
 *
 * The `Date.now()` convention those cases describe was the workaround: stamp
 * a capture that is not a turn with something huge so it sorts last and
 * survives the cap. It is harmless now and nothing depends on it, because
 * the row's own `ts` is what decides.
 *
 * `getByTurn` keys on (chat, index, kind), which is separate and unchanged:
 * two snapshots can legitimately share an index.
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
  it('drops the oldest first, whatever kind it is', async () => {
    // Captured in order, so the lowest index is also the oldest — which is
    // why this case passed under either rule.
    await store.capture('c1', 1, 'checkpoint');
    await store.capture('c1', 2, 'checkpoint');
    await store.capture('c1', 3, 'checkpoint');

    store.enforceLimit('c1', 2);

    const left = store.list('c1').map((s) => s.turnIndex).sort((a, b) => a - b);
    expect(left).toEqual([2, 3]);
  });

  it('keeps a Date.now()-stamped capture, which the convention aimed at', async () => {
    // Under the old rule the huge index is what saved it. Under age it
    // survives because it was captured last, which is the same answer for
    // a better reason — and the reason that still holds when a later
    // capture is not stamped that way.
    await store.capture('c1', 1, 'checkpoint');
    await store.capture('c1', 2, 'checkpoint');
    const net = await store.capture('c1', Date.now(), 'turn');

    store.enforceLimit('c1', 1);

    expect(store.list('c1').map((s) => s.id)).toEqual([net.id]);
  });

  it('a net captured before the checkpoints is still the first to go', async () => {
    // The original bug was about its INDEX; what this now pins is that being
    // first in time is enough on its own. A safety net has to be captured
    // when it is needed, not before the thing it protects against.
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

/**
 * `turn_index` is two different numbers, so it cannot order by age.
 *
 * A `turn` capture is stamped with `agent.history.length` and a `checkpoint`
 * with the count of authored USER messages — the store’s own `SnapshotKind`
 * doc says so, and calls the mismatch out: "The two index spaces are
 * different and must never be mixed."
 *
 * `enforceLimit` mixed them. It ordered by `turn_index ASC` and dropped the
 * head, so what it really dropped was whichever kind counts more slowly.
 * History grows by two or three per message; the user-message count grows by
 * one. Simulate thirty messages of a session and the checkpoints sit at
 * 0…29 while the turn captures sit at 3, 6, 9 … 90, and the cap eats the
 * checkpoints — ALL of them, newest included — before it reaches a turn
 * capture from twenty-five turns ago.
 *
 * So "rewind to this point" on the message a user just sent finds nothing,
 * while the undo snapshot for a turn they have forgotten survives. The tests
 * above pinned the `Date.now()` convention that works around this by making
 * an index pretend to be a timestamp; the honest fix is to order by the
 * timestamp the row already carries.
 *
 * This became reachable the moment the REPL’s agent started capturing every
 * turn: before, a CLI chat held only the snapshots a user typed `/snapshot`
 * for and never came near the cap of fifty.
 */
describeIfSqlite('eviction is by age, because the index is not one scale', () => {
  /** A session: one checkpoint per user message, one turn capture per
   *  iteration, in the order they really happen. */
  const playSession = async (messages: number): Promise<void> => {
    let history = 0;
    for (let m = 0; m < messages; m++) {
      await store.capture('c1', m, 'checkpoint');
      history += 2;
      await store.capture('c1', history, 'turn');
      history += 1;
    }
  };

  it('keeps the newest checkpoint, not the oldest turn capture', async () => {
    await playSession(30);
    store.enforceLimit('c1', 20);

    const left = store.list('c1');
    const checkpoints = left.filter((s) => s.kind === 'checkpoint');
    expect(
      checkpoints.length,
      'every checkpoint was evicted before any turn capture'
    ).toBeGreaterThan(0);
    // The one a user would actually reach for: the message they just sent.
    expect(checkpoints.map((s) => s.turnIndex)).toContain(29);
  });

  it('what survives is the newest, whatever kind it is', async () => {
    const order: string[] = [];
    let history = 0;
    for (let m = 0; m < 30; m++) {
      order.push((await store.capture('c1', m, 'checkpoint')).id);
      history += 2;
      order.push((await store.capture('c1', history, 'turn')).id);
      history += 1;
    }

    store.enforceLimit('c1', 10);

    const left = new Set(store.list('c1').map((s2) => s2.id));
    expect(left.size).toBe(10);
    // The last ten CAPTURED, in the order they happened — which is the whole
    // of what 'oldest' means and what an index on two scales cannot say.
    expect([...left].sort()).toEqual(order.slice(-10).sort());
  });

  it('ties break on insertion order, so a same-millisecond burst is stable', async () => {
    // Three captures inside one millisecond is ordinary on a fast disk, and
    // `ts` alone would leave the eviction order to SQLite.
    const a = await store.capture('c1', 1, 'turn');
    const b = await store.capture('c1', 2, 'turn');
    const c = await store.capture('c1', 3, 'turn');
    store.enforceLimit('c1', 1);
    const left = store.list('c1').map((s) => s.id);
    expect(left).toEqual([c.id]);
    expect(left).not.toContain(a.id);
    expect(left).not.toContain(b.id);
  });
});

/**
 * The list a user picks from is the same question.
 *
 * `list()` ordered by `turn_index ASC` too, and for the same reason it could
 * not order the eviction it could not order this: every checkpoint sorts
 * before every turn capture once the two scales diverge. `/snapshots` is the
 * one surface that prints this list, and a user reads it to choose what to
 * rewind to — so it showed thirty checkpoints and then thirty turn captures
 * rather than the session in the order it happened.
 *
 * `undo-redo.ts` was never affected: its `timeline()` re-sorts by `ts`
 * itself, which is the same conclusion reached independently one layer up.
 */
describeIfSqlite('the order snapshots are listed in', () => {
  it('is the order they were captured', async () => {
    const order: string[] = [];
    let history = 0;
    for (let m = 0; m < 5; m++) {
      order.push((await store.capture('c1', m, 'checkpoint')).id);
      history += 2;
      order.push((await store.capture('c1', history, 'turn')).id);
      history += 1;
    }
    expect(store.list('c1').map((s2) => s2.id)).toEqual(order);
  });
});

/**
 * Two rows can share (chat, index, kind), and the query picked one at random.
 *
 * A checkpoint is indexed by the count of authored USER messages, so the
 * index is a position in the timeline rather than an identity — and the
 * timeline is TRUNCATED by `Chat.RewindTo`, by `EditAndResubmit`, and by
 * `/undo`. Rewind to message 1 and send another: that message is at position
 * 1 again, and `captureCheckpoint` stamps a second checkpoint with the same
 * 1. `capture` inserts under a fresh uuid, so both rows live.
 *
 * `getByTurn` then ran `… AND turn_index = ? AND kind = ? LIMIT 1` with no
 * ORDER BY, which asks SQLite to pick, and SQLite picks the one it reaches
 * first — the OLDER row. Its one production caller is the checkpoint rewind
 * in `ipc/chat.ts`, so rewinding to a point a second time restored the tree
 * from before the message that is no longer there.
 *
 * The newest row for that key is the one the current timeline means. `turn`
 * snapshots can collide the same way and for a different reason — the
 * compactor REPLACES the history with a summary, so `history.length` drops
 * and later captures reuse indices a past turn already had — and nothing
 * reads those by index today, which is luck rather than design.
 */
describeIfSqlite('when two snapshots share an index', () => {
  it('the rewind gets the newest, not the first one written', async () => {
    const before = await store.capture('c1', 1, 'checkpoint');
    // The user rewinds to message 1 and sends a different one. Same position,
    // same kind, new tree.
    const after = await store.capture('c1', 1, 'checkpoint');

    expect(store.getByTurn('c1', 1, 'checkpoint')?.id, 'the rewind restored a superseded tree').toBe(
      after.id
    );
    expect(before.id).not.toBe(after.id);
  });

  it('and so does the chat', async () => {
    db.prepare(
      `INSERT INTO chats (id, workspace_id, title, created, updated) VALUES ('c2','w','t',0,0)`
    ).run();
    const mine = await store.capture('c1', 7, 'checkpoint');
    await store.capture('c2', 7, 'checkpoint');
    expect(store.getByTurn('c1', 7, 'checkpoint')?.id).toBe(mine.id);
  });

  it('answers null for an index nothing carries', async () => {
    await store.capture('c1', 1, 'checkpoint');
    expect(store.getByTurn('c1', 2, 'checkpoint')).toBeNull();
  });
});
