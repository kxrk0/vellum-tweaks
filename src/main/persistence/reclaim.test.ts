import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { stripComments } from '@shared/strip-comments';
import type Database from 'better-sqlite3';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describeIfSqlite, openDbAt } from './test-sqlite';
import { shouldReclaim, reclaimFreeSpace, MIN_FREE_BYTES, MIN_FREE_SHARE } from './reclaim';

/**
 * The database never gave a page back.
 *
 * SQLite moves the pages of a deleted row to a freelist and reuses them; it
 * does not return them to the filesystem. Nothing in this repository has ever
 * run `VACUUM` and `auto_vacuum` was 0 (NONE) on every database it writes, so
 * the file sits at its high-water mark forever. Snapshot manifests are the
 * churn that fills it: one per turn, ~183 KB on a 1,392-file repository, and
 * `enforceLimit` deletes them steadily.
 *
 * Measured on this machine, 2026-09-22:
 *
 *   vellum-code-dev/vellum.db    601.8 MB, 598.2 MB free — 99% empty
 *   vellum-code/vellum.db         72.6 MB,  50.5 MB free — 70% empty
 *
 * And `backupIfDue` copies the file whole, keeping five: 5 x 630 MB = 3.0 GB
 * of backups on the dev build beside a 601 MB live file, for 3.5 MB of data.
 * 3.6 GB of a user's AppData, 99% of it nothing.
 *
 * `VACUUM` costs what the LIVE data costs, not what the file costs: 23 ms to
 * take the 601.8 MB file to 3.5 MB, 146 ms to take the 72.6 MB one to 22.0 MB.
 * It also converts the file to `auto_vacuum = INCREMENTAL`, after which a
 * boot-time `PRAGMA incremental_vacuum` returns free pages without rewriting
 * anything, so the full rewrite happens at most once.
 */

describe('shouldReclaim', () => {
  const stats = (pageCount: number, freelistCount: number) => ({
    pageCount,
    freelistCount,
    pageSize: 4096,
  });

  it('reclaims the file this was measured on', () => {
    // 601.8 MB, 99% free.
    expect(shouldReclaim(stats(154_052, 153_140))).toBe(true);
  });

  it('reclaims a file that is mostly free but smaller', () => {
    // 72.6 MB, 70% free.
    expect(shouldReclaim(stats(18_573, 12_936))).toBe(true);
  });

  it('leaves a fresh database alone', () => {
    expect(shouldReclaim(stats(64, 0))).toBe(false);
  });

  it('leaves a big file with a small share of free pages alone', () => {
    // 2 GB with 1.6% free: 32 MB is above the floor, but rewriting 2 GB to
    // win 32 MB is the wrong trade.
    expect(shouldReclaim(stats(524_288, 8_192))).toBe(false);
  });

  it('leaves a small file with a big share of free pages alone', () => {
    // 4 MB, 50% free. The share says yes and the bytes say it is not worth a
    // rewrite — both have to agree.
    expect(shouldReclaim(stats(1_024, 512))).toBe(false);
  });

  it('is exact at the floor, so the constants are the rule', () => {
    const pages = 200_000;
    const atFloor = Math.ceil(MIN_FREE_BYTES / 4096);
    expect(shouldReclaim(stats(pages, atFloor - 1))).toBe(false);
    // At the floor the bytes qualify; the share still has to.
    expect(shouldReclaim(stats(pages, Math.ceil(pages * MIN_FREE_SHARE)))).toBe(true);
  });

  it('answers false on an empty file rather than dividing by zero', () => {
    expect(shouldReclaim(stats(0, 0))).toBe(false);
  });
});

describeIfSqlite('reclaimFreeSpace', () => {
  const fresh = (): { db: Database.Database; file: string; dir: string } => {
    const dir = mkdtempSync(path.join(tmpdir(), 'vlm-reclaim-'));
    const file = path.join(dir, 'vellum.db');
    const db = openDbAt(file);
    db.pragma('journal_mode = WAL');
    return { db, file, dir };
  };

  /** Write and delete enough rows to leave a large freelist. */
  const bloat = (db: Database.Database): void => {
    db.exec('CREATE TABLE blobs (id INTEGER PRIMARY KEY, body TEXT NOT NULL)');
    const ins = db.prepare('INSERT INTO blobs (body) VALUES (?)');
    const body = 'x'.repeat(200_000);
    const many = db.transaction(() => {
      for (let i = 0; i < 400; i++) ins.run(body);
    });
    many();
    db.exec('DELETE FROM blobs');
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  };

  it('gives the pages back, and keeps the rows', () => {
    const { db, file, dir } = fresh();
    try {
      bloat(db);
      db.prepare('INSERT INTO blobs (body) VALUES (?)').run('kept');
      db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      const before = statSync(file).size;
      expect(before).toBeGreaterThan(MIN_FREE_BYTES);

      const out = reclaimFreeSpace(db);
      db.exec('PRAGMA wal_checkpoint(TRUNCATE)');

      expect(out.reclaimed).toBe(true);
      expect(statSync(file).size).toBeLessThan(before / 2);
      expect(db.prepare('SELECT COUNT(*) AS n FROM blobs').get()).toEqual({ n: 1 });
      expect(db.prepare('SELECT body FROM blobs').get()).toEqual({ body: 'kept' });
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('leaves the file in incremental mode, so the rewrite happens once', () => {
    const { db, file, dir } = fresh();
    try {
      bloat(db);
      reclaimFreeSpace(db);
      expect(db.pragma('auto_vacuum', { simple: true })).toBe(2);

      // Second pass: free pages come back without another full rewrite.
      const ins = db.prepare('INSERT INTO blobs (body) VALUES (?)');
      const body = 'y'.repeat(200_000);
      db.transaction(() => {
        for (let i = 0; i < 400; i++) ins.run(body);
      })();
      db.exec('DELETE FROM blobs');
      db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      const swollen = statSync(file).size;

      const out = reclaimFreeSpace(db);
      db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      expect(out.reclaimed).toBe(true);
      expect(statSync(file).size).toBeLessThan(swollen / 2);
      // And by the CHEAP path. Without this the two are indistinguishable:
      // a full rewrite shrinks the file just as well, and converting would
      // have bought nothing.
      expect(out.mode).toBe('incremental');
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('does nothing to a database that has nothing to give', () => {
    const { db, dir } = fresh();
    try {
      db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY)');
      const out = reclaimFreeSpace(db);
      expect(out.reclaimed).toBe(false);
      expect(out.freedBytes).toBe(0);
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

/**
 * And `getDb` has to call it, before the backup.
 *
 * `getDb` opens a real database at Electron's userData, so the wiring cannot
 * be driven here — it is read, the way `cli-agent-deps.test.ts` reads which
 * deps an Agent is handed. Two mutants walked through a suite that only asked
 * the function: one deleted the call, and one moved it below `backupIfDue`,
 * which copies the file whole and keeps five. Reclaiming after the backup
 * would have written 3.0 GB of bloat to disk and then shrunk the original.
 */
describe('the boot path', () => {
  const file = stripComments(readFileSync(new URL('./db.ts', import.meta.url), 'utf8'));
  // `getDb`'s BODY, not the whole file: `backupIfDue` is declared further
  // down and its declaration comes first in the text.
  const open = file.indexOf('export function getDb');
  const src = file.slice(open, file.indexOf('export function', open + 20));

  it('reclaims before it backs up', () => {
    expect(open, 'getDb moved').toBeGreaterThan(-1);
    const reclaim = src.indexOf('reclaimFreeSpace(');
    const backup = src.indexOf('backupIfDue(');
    expect(reclaim, 'getDb never reclaims').toBeGreaterThan(-1);
    expect(backup, 'the backup call moved').toBeGreaterThan(-1);
    expect(reclaim, 'the backup is taken before the reclaim').toBeLessThan(backup);
  });
});
