import { promises as fs } from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import { logger } from '../core/logger';

/**
 * Boost session history. Lightweight on-disk log of every Boost & Play
 * session — what was applied, how long it ran, why it ended. Lives at
 * `<userData>/boost-history.json` and is capped at 50 entries to keep
 * the file from growing unbounded.
 *
 * The renderer surfaces this as a "Geçmiş" timeline so the user can
 * answer "what did Vellum actually do for me?" — a question the rest of
 * the app deliberately keeps invisible during a session.
 */

export interface BoostHistoryEntry {
  /** Stable id used by the renderer for keying / detail navigation. */
  id: string;
  /** Profile that was boosted. Matches a `GameProfile.id`. */
  profileId: string;
  /** Display name at the time the boost started — captured up-front in
   *  case the profile gets renamed/removed later. */
  gameName: string;
  /** Wall-clock timestamps in ms. `endedAt` is null while the session
   *  is still in flight. */
  startedAt: number;
  endedAt: number | null;
  /** Tweak ids that successfully applied. */
  appliedTweakIds: string[];
  /** Number of tweaks reverted at session end (often equals appliedTweakIds.length
   *  but can be lower if some failed to revert). */
  revertedCount: number;
  /** Why the session ended. Mirrors `GameExitEvent.reason` plus a couple
   *  of internal states for in-flight / cancel rows. */
  exitReason:
    | 'in-flight'
    | 'normal'
    | 'no-revert'
    | 'launcher-timeout'
    | 'hard-ceiling'
    | 'launch-failed'
    | 'cancelled'
    | 'error';
  /** Free-form message attached at end (e.g. error description). */
  exitMessage?: string;
  /** Whether the boost session also flipped a few opt-in side features
   *  on this run, captured for richer history rows. */
  flags: {
    sessionOnly: boolean;
    trueStretch: boolean;
    backgroundSuspend: boolean;
    gpuOverrides: boolean;
  };
}

const MAX_ENTRIES = 50;

function filePath(): string {
  return path.join(app.getPath('userData'), 'boost-history.json');
}

let memCache: BoostHistoryEntry[] | null = null;

async function readAll(): Promise<BoostHistoryEntry[]> {
  if (memCache) return memCache;
  try {
    const raw = await fs.readFile(filePath(), 'utf-8');
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      memCache = parsed as BoostHistoryEntry[];
      return memCache;
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      logger.warn('boost-history read failed; starting fresh:', err);
    }
  }
  memCache = [];
  return memCache;
}

let writeChain: Promise<void> = Promise.resolve();

async function writeAll(next: BoostHistoryEntry[]): Promise<void> {
  const op = writeChain.then(async () => {
    await fs.mkdir(path.dirname(filePath()), { recursive: true });
    await fs.writeFile(filePath(), JSON.stringify(next, null, 2), 'utf-8');
    memCache = next;
  });
  writeChain = op.catch(() => undefined);
  return op;
}

function makeId(): string {
  return `boost-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Record the start of a new boost session. Returns the entry id which
 * the caller stashes and passes to `recordEnd` later.
 */
export async function recordStart(args: {
  profileId: string;
  gameName: string;
  flags: BoostHistoryEntry['flags'];
}): Promise<string> {
  const all = await readAll();
  const entry: BoostHistoryEntry = {
    id: makeId(),
    profileId: args.profileId,
    gameName: args.gameName,
    startedAt: Date.now(),
    endedAt: null,
    appliedTweakIds: [],
    revertedCount: 0,
    exitReason: 'in-flight',
    flags: args.flags
  };
  // Prepend (newest first), cap at MAX_ENTRIES.
  const next = [entry, ...all].slice(0, MAX_ENTRIES);
  await writeAll(next);
  return entry.id;
}

/**
 * Mid-session update — patches the applied tweak list as tweaks succeed.
 * We store this incrementally so a crashed-mid-boost row in the log is
 * still informative ("we got 7 of 13 tweaks done before the crash").
 */
export async function recordApplied(
  entryId: string,
  appliedTweakIds: string[]
): Promise<void> {
  const all = await readAll();
  const idx = all.findIndex((e) => e.id === entryId);
  if (idx < 0) return;
  const next = [...all];
  next[idx] = { ...next[idx]!, appliedTweakIds: [...appliedTweakIds] };
  await writeAll(next);
}

/**
 * Finalise the entry. Sets `endedAt`, exit reason, and how many tweaks
 * actually got reverted (which may differ from how many got applied).
 */
export async function recordEnd(
  entryId: string,
  args: {
    exitReason: BoostHistoryEntry['exitReason'];
    revertedCount: number;
    exitMessage?: string;
  }
): Promise<void> {
  const all = await readAll();
  const idx = all.findIndex((e) => e.id === entryId);
  if (idx < 0) return;
  const next = [...all];
  next[idx] = {
    ...next[idx]!,
    endedAt: Date.now(),
    exitReason: args.exitReason,
    revertedCount: args.revertedCount,
    exitMessage: args.exitMessage
  };
  await writeAll(next);
}

export async function listHistory(): Promise<BoostHistoryEntry[]> {
  return readAll();
}

export async function clearHistory(): Promise<void> {
  await writeAll([]);
}

/**
 * Boot-time orphan repair. If the app crashed mid-boost, the latest
 * entry will still have `exitReason === 'in-flight'`. Mark those as
 * 'error' with a clear message so the history row reads correctly.
 */
export async function reconcileOnBoot(): Promise<void> {
  const all = await readAll();
  let dirty = false;
  for (const e of all) {
    if (e.exitReason === 'in-flight' && e.endedAt === null) {
      e.endedAt = Date.now();
      e.exitReason = 'error';
      e.exitMessage =
        'Vellum oturum sürerken kapandı; tweak\'ler bir sonraki açılışta otomatik geri alındı.';
      dirty = true;
    }
  }
  if (dirty) await writeAll(all);
}
