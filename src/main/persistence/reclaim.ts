import type Database from 'better-sqlite3';
import { logger } from '../core/logger';

/**
 * Giving pages back to the filesystem.
 *
 * SQLite moves the pages of a deleted row onto a freelist and reuses them; it
 * does not shrink the file. Nothing here ever ran `VACUUM` and every database
 * this app writes was created with `auto_vacuum = 0` (NONE), so a file only
 * ever grew to its high-water mark and stayed there. Snapshot manifests are
 * what fills it — one per turn, ~183 KB on a 1,392-file repository, deleted
 * steadily by `enforceLimit`.
 *
 * Measured on this machine, 2026-09-22:
 *
 *   vellum-code-dev/vellum.db   601.8 MB, 598.2 MB free — 99% empty
 *   vellum-code/vellum.db        72.6 MB,  50.5 MB free — 70% empty
 *
 * And `backupIfDue` copies the file whole and keeps five of them, so the dev
 * build carried 3.0 GB of backups beside a 601 MB live file for 3.5 MB of
 * data. The reclaim runs BEFORE the backup in `getDb` for that reason.
 */

/**
 * Below this, a rewrite is not worth its own cost.
 *
 * 32 MB is roughly where the saving stops being something a user would
 * notice in a folder listing, and it keeps a fresh install — which has no
 * free pages at all — out of the path entirely.
 */
export const MIN_FREE_BYTES = 32 * 1024 * 1024;

/**
 * And below this share, the rewrite costs more than it returns: `VACUUM`
 * copies the LIVE data, so a 2 GB file with 32 MB free would be rewritten
 * almost in full to win 1.6%.
 */
export const MIN_FREE_SHARE = 0.25;

export interface DbSpace {
  pageCount: number;
  freelistCount: number;
  pageSize: number;
}

/**
 * Whether this file has enough dead space to be worth rewriting.
 *
 * BOTH conditions, because each alone is wrong in one direction: 25% of a
 * 4 MB file is a megabyte, and 32 MB of a 2 GB file is 1.6%.
 *
 * Pure and exported for the reason `pruneVanished` and `archiveSources` are —
 * the decision is arithmetic and can be asked without a database.
 */
export function shouldReclaim({ pageCount, freelistCount, pageSize }: DbSpace): boolean {
  // No guard for `pageCount === 0`: a file with no pages has no free ones
  // either, so the floor below refuses it before the ratio is reached.
  const freeBytes = freelistCount * pageSize;
  if (freeBytes < MIN_FREE_BYTES) return false;
  return freelistCount / pageCount >= MIN_FREE_SHARE;
}

function space(db: Database.Database): DbSpace {
  const read = (name: string): number => Number(db.pragma(name, { simple: true }) ?? 0);
  return {
    pageCount: read('page_count'),
    freelistCount: read('freelist_count'),
    pageSize: read('page_size'),
  };
}

export interface ReclaimResult {
  reclaimed: boolean;
  freedBytes: number;
  /**
   * Which path ran. `rewrite` is the one-time `VACUUM` that also converts the
   * file; `incremental` is the truncation a converted file answers with, and
   * the difference is the whole point of converting — without it nothing can
   * tell that the second pass got cheaper.
   */
  mode?: 'incremental' | 'rewrite';
}

/**
 * Return the dead space, once the file has enough of it to matter.
 *
 * Two paths, and the difference is whether the file has been converted yet.
 * A file already in INCREMENTAL mode answers `PRAGMA incremental_vacuum`,
 * which truncates the freelist without rewriting anything. One still in NONE
 * gets `auto_vacuum = INCREMENTAL` followed by `VACUUM`, which reclaims AND
 * converts, so the full rewrite happens at most once per database.
 *
 * The cost is the LIVE data, not the file: measured, 23 ms to take the
 * 601.8 MB file to 3.5 MB and 146 ms to take the 72.6 MB one to 22.0 MB.
 *
 * Never throws. A database that refuses to vacuum — a stray open statement, a
 * read-only mount — is a database that keeps working with a large file, and
 * failing the boot over housekeeping would be the worse trade.
 */
export function reclaimFreeSpace(db: Database.Database): ReclaimResult {
  try {
    const before = space(db);
    if (!shouldReclaim(before)) return { reclaimed: false, freedBytes: 0 };

    const incremental = Number(db.pragma('auto_vacuum', { simple: true })) === 2;
    if (incremental) {
      db.pragma('incremental_vacuum');
    } else {
      // Order matters: the pragma only takes effect on the rewrite that
      // follows it, and on an existing file that rewrite is the VACUUM.
      db.pragma('auto_vacuum = INCREMENTAL');
      db.exec('VACUUM');
    }

    const after = space(db);
    const freedBytes = (before.pageCount - after.pageCount) * before.pageSize;
    const mode = incremental ? 'incremental' : 'rewrite';
    logger.info(
      `[db] reclaimed ${Math.round(freedBytes / 1024 / 1024)} MB of free pages ` +
        `by ${mode} (${before.pageCount} -> ${after.pageCount} pages)`
    );
    return { reclaimed: true, freedBytes, mode };
  } catch (err) {
    logger.warn('[db] could not reclaim free pages:', err);
    return { reclaimed: false, freedBytes: 0 };
  }
}
