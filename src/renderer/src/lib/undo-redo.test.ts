import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { undoOnce, redoOnce, resetUndoState } from './undo-redo';
import type { SnapshotSummary } from '@shared/types';

/**
 * Simulated snapshot backend: `files` is the "workspace tree" (a string),
 * snapshots store trees by id, restore overwrites the tree.
 */
function makeBackend(initialTurns: string[]) {
  let tree = initialTurns[initialTurns.length - 1] ?? '';
  let nextId = 100;
  let ts = 1000;
  const snaps: Array<SnapshotSummary & { tree: string }> = initialTurns.map((t, i) => ({
    id: `s${i}`,
    chatId: 'c1',
    turnIndex: i,
    ts: ts++,
    fileCount: 1,
    tree: t,
  } as SnapshotSummary & { tree: string }));

  const api = {
    snapshots: {
      list: async (): Promise<SnapshotSummary[]> => snaps.map(({ tree: _t, ...s }) => s as SnapshotSummary),
      capture: async (): Promise<SnapshotSummary> => {
        const snap = { id: `r${nextId++}`, chatId: 'c1', turnIndex: 99, ts: ts++, fileCount: 1, tree } as SnapshotSummary & { tree: string };
        snaps.push(snap);
        return snap as SnapshotSummary;
      },
      restore: async (id: string): Promise<{ restored: number; deleted: number }> => {
        const snap = snaps.find((s) => s.id === id);
        if (!snap) throw new Error(`no snapshot ${id}`);
        tree = snap.tree;
        return { restored: 1, deleted: 0 };
      },
    },
  };
  return { api, getTree: () => tree, addTurn: (t: string) => {
    tree = t;
    snaps.push({ id: `s${snaps.length}`, chatId: 'c1', turnIndex: snaps.length, ts: ts++, fileCount: 1, tree: t } as SnapshotSummary & { tree: string });
  } };
}

function install(api: unknown): void {
  (window as unknown as { api: unknown }).api = api;
}

describe('undo/redo walk', () => {
  beforeEach(() => resetUndoState());

  it('undo restores the previous turn state', async () => {
    const b = makeBackend(['v1', 'v2', 'v3']);
    install(b.api);
    const r = await undoOnce('c1');
    expect(r).toMatchObject({ ok: true, depth: 1 });
    expect(b.getTree()).toBe('v2');
  });

  it('repeated undo keeps walking backwards past its own redo checkpoints', async () => {
    const b = makeBackend(['v1', 'v2', 'v3']);
    install(b.api);
    await undoOnce('c1');
    const r2 = await undoOnce('c1');
    expect(r2).toMatchObject({ ok: true, depth: 2 });
    expect(b.getTree()).toBe('v1');
    // Bottom of the timeline.
    const r3 = await undoOnce('c1');
    expect(r3).toEqual({ ok: false, reason: 'nothing-to-undo' });
  });

  it('redo returns to the pre-undo tree', async () => {
    const b = makeBackend(['v1', 'v2', 'v3']);
    install(b.api);
    await undoOnce('c1'); // → v2
    const r = await redoOnce('c1');
    expect(r).toMatchObject({ ok: true, depth: 0 });
    expect(b.getTree()).toBe('v3');
  });

  it('redo with no prior undo refuses', async () => {
    const b = makeBackend(['v1', 'v2']);
    install(b.api);
    expect(await redoOnce('c1')).toEqual({ ok: false, reason: 'nothing-to-redo' });
  });

  it('a new agent turn resets the walk (linear history)', async () => {
    const b = makeBackend(['v1', 'v2', 'v3']);
    install(b.api);
    await undoOnce('c1'); // → v2
    b.addTurn('v4'); // agent did new work — new newest snapshot
    const r = await undoOnce('c1');
    expect(r).toMatchObject({ ok: true, depth: 1 });
    // Undo from the NEW tip: previous turn state is v2 (the tree undo left
    // behind became v4's predecessor... walk targets the snapshot BELOW the
    // new tip in the filtered timeline).
    expect(b.getTree()).not.toBe('v4');
    // Redo stack from the old walk must have dropped.
    // (one redo IS available from this new walk's own undo)
    await redoOnce('c1');
    expect(b.getTree()).toBe('v4');
  });
});

/**
 * Every "one turn back" goes through the same door.
 *
 * `TurnFilesCard`'s Undo and `/undo` already shared `undoOnce` — CLAUDE.md
 * says of them "so the two cannot disagree about what one turn back means".
 * Double-Esc did not. It called `snapshots.restore(getLatestSnapshot(chatId))`
 * directly, and that was wrong twice:
 *
 *   - the NEWEST snapshot is the tree as it stood AFTER the last turn, so the
 *     gesture undid nothing; it discarded whatever had changed since, which on
 *     a machine where the user edits their own files is the user's own work
 *   - a raw restore captures no redo target, so there was nothing to go back to
 *
 * Two presses of Escape is not a gesture anyone means twice — Escape closes an
 * overlay, and a second one lands on this. The behaviour of `undoOnce` is
 * covered above; what this pins is that the shortcut uses it.
 */
describe('the double-Esc shortcut', () => {
  // Comments stripped: the fix's own explanation quotes the call it replaced,
  // and a source-shape test that reads prose is testing prose.
  const app = readFileSync(path.join(__dirname, '..', 'App.tsx'), 'utf8')
    .replace(/\r\n/g, '\n')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');

  it('undoes through undoOnce', () => {
    expect(app).toContain("import { undoOnce } from '@/lib/undo-redo'");
    expect(app).toMatch(/undoOnce\(activeChatId\)/);
  });

  it('never restores a snapshot on its own', () => {
    // The raw path is what skipped the redo capture. There is no call site in
    // the shell that should own that decision.
    expect(app).not.toMatch(/snapshots\??\.?\s*\.restore\(/);
  });

  it('reports what the undo did, not which turn it thinks it is on', () => {
    // The old toast said "Restored to turn N" about the turn it had not moved
    // off — wrong, and the opposite of reassuring after an accidental gesture.
    expect(app).not.toContain('Restored to turn');
    expect(app).toContain("t('turn.undone'");
    expect(app).toContain("t('turn.nothingToUndo')");
  });
});
