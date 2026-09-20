import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

vi.mock('electron', () => ({
  app: { getPath: () => userData },
}));

import type Database from 'better-sqlite3';
import { createHash, randomUUID } from 'node:crypto';
import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  writeFileSync,
  readFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { SnapshotStore } from './store';
import type { WorkspaceService } from '../workspace/service';
import { openMemoryDb, describeIfSqlite } from '../persistence/test-sqlite';
import { migrate } from '../persistence/db';

/**
 * One path that cannot be written must not take the whole rewind with it.
 *
 * `restore` already states this rule for a blob it cannot READ — "skip just
 * that file rather than aborting the whole rewind and losing every other
 * file's restore" — and then did not apply it to the WRITE two lines below.
 * `fs.mkdir` and `fs.writeFile` sat bare in the loop, so the first path that
 * refused threw out of `restore` with a raw errno, after some files had
 * already been rewritten and before the rest were reached: a tree left
 * half-way between two turns, with the error naming one file and saying
 * nothing about the others.
 *
 * It is not a rare shape. The manifest is a list of paths from a past turn
 * and the disk has moved since: the agent replaced a file with a directory of
 * the same name, a build put a directory where a file was, or — the ordinary
 * Windows case the `skipped` field was added for — something holds the file
 * open. Capture survives all three by design; restore did not.
 *
 * The counters are the other half. A restore that dropped files used to say
 * only how many it wrote, so the honest report is `failed` beside `missing`,
 * and the two are different facts: `missing` is our blob store having lost the
 * content, `failed` is the workspace refusing the write.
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

/** Where `capture` parked the blob for this exact content. */
function blobPathFor(content: string): string {
  const hash = createHash('sha256').update(Buffer.from(content)).digest('hex');
  return path.join(userData, 'snapshots', 'blobs', hash.slice(0, 2), hash);
}

beforeEach(() => {
  userData = mkdtempSync(path.join(tmpdir(), 'vlm-snap-ud-'));
  root = mkdtempSync(path.join(tmpdir(), 'vlm-snap-fail-'));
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
  rmSync(userData, { recursive: true, force: true });
});

describeIfSqlite('a file that will not be written', () => {
  it('does not abort the rewind for every other file', async () => {
    // Unique content so the content-addressed blobs cannot collide with
    // another run's.
    const tag = randomUUID();
    writeFileSync(path.join(root, 'blocked.ts'), `blocked ${tag}\n`);
    writeFileSync(path.join(root, 'z.ts'), `old ${tag}\n`);
    // `blocked.ts` is listed FIRST, so the manifest reaches it before `z.ts`.
    // A loop that throws here never gets to the file after it.
    listed = ['blocked.ts', 'z.ts'];

    const snap = await store.capture('c1', 1);

    // The turn after: both files move on, and `blocked.ts` becomes a
    // directory — the shape `writeFile` cannot satisfy on any platform.
    rmSync(path.join(root, 'blocked.ts'));
    mkdirSync(path.join(root, 'blocked.ts'));
    writeFileSync(path.join(root, 'blocked.ts', 'child.ts'), 'in the way\n');
    writeFileSync(path.join(root, 'z.ts'), `new ${tag}\n`);
    listed = ['blocked.ts/child.ts', 'z.ts'];

    const r = await store.restore(snap.id);

    // The file after the failure is back at the snapshot's content. Before
    // the fix this line was never reached: `restore` rejected with EISDIR.
    expect(readFileSync(path.join(root, 'z.ts'), 'utf-8')).toBe(`old ${tag}\n`);
    expect(r.failed, 'the unwritable path was not reported').toBe(1);
    // It is not counted as written, and it is not a missing blob either —
    // the blob is right there, the workspace refused it.
    expect(r.restored).toBe(1);
    expect(r.missing).toBe(0);
  });

  it('a clean restore reports no failures', async () => {
    const tag = randomUUID();
    writeFileSync(path.join(root, 'a.ts'), `one ${tag}\n`);
    listed = ['a.ts'];
    const snap = await store.capture('c1', 1);

    writeFileSync(path.join(root, 'a.ts'), `two ${tag}\n`);
    const r = await store.restore(snap.id);

    expect(readFileSync(path.join(root, 'a.ts'), 'utf-8')).toBe(`one ${tag}\n`);
    expect(r.restored).toBe(1);
    expect(r.failed).toBe(0);
    expect(r.missing).toBe(0);
  });

  it('a blob we lost is still `missing`, not `failed`', async () => {
    const tag = randomUUID();
    const content = `gone ${tag}\n`;
    writeFileSync(path.join(root, 'a.ts'), content);
    listed = ['a.ts'];
    const snap = await store.capture('c1', 1);

    // The content-addressed blob disappears (manual cleanup, disk error, a GC
    // that raced the capture) while the workspace file moves on.
    rmSync(blobPathFor(content), { force: true });
    writeFileSync(path.join(root, 'a.ts'), `changed ${tag}\n`);

    const r = await store.restore(snap.id);
    expect(r.missing).toBe(1);
    expect(r.failed).toBe(0);
    expect(r.restored).toBe(0);
  });
});

describe('the counts a restore reports', () => {
  it('names the four ways a path can end up untouched', () => {
    // A reminder in test form: the shape is part of the IPC contract, mirrored
    // by hand in `preload/index.ts` and `renderer/src/lib/host.ts`, and those
    // two declared `{restored, deleted}` alone while main returned four more.
    // A field main adds and the mirrors do not is invisible to every surface.
    const keys: Array<keyof Awaited<ReturnType<SnapshotStore['restore']>>> = [
      'restored',
      'deleted',
      'missing',
      'skipped',
      'failed',
    ];
    expect(new Set(keys).size).toBe(5);
  });
});
