import { app } from 'electron';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { GamePrefs } from '@shared/types';
import { logger } from '../core/logger';

type PrefsMap = Record<string, GamePrefs>;

function filePath(): string {
  return path.join(app.getPath('userData'), 'game-prefs.json');
}

let memCache: PrefsMap | null = null;

/**
 * Read the on-disk preferences. Result is memoised for the process
 * lifetime; mutate via `setTrueStretch` to keep the cache in sync.
 */
export async function readAllPrefs(): Promise<PrefsMap> {
  if (memCache) return memCache;
  let loaded: PrefsMap;
  try {
    const raw = await fs.readFile(filePath(), 'utf-8');
    const parsed = JSON.parse(raw);
    loaded = parsed && typeof parsed === 'object' ? parsed : {};
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      logger.warn('game-prefs read failed; starting fresh:', err);
    }
    loaded = {};
  }
  memCache = loaded;
  return memCache;
}

let writeChain: Promise<void> = Promise.resolve();

async function writeAllPrefs(next: PrefsMap): Promise<void> {
  const op = writeChain.then(async () => {
    await fs.mkdir(path.dirname(filePath()), { recursive: true });
    await fs.writeFile(filePath(), JSON.stringify(next, null, 2), 'utf-8');
    // Cache is updated only after disk write succeeds, so a transient
    // I/O failure doesn't silently diverge in-memory state from disk.
    memCache = next;
  });
  // The chain itself swallows errors so the next write isn't blocked,
  // but the caller still sees the rejection from `op`.
  writeChain = op.catch(() => undefined);
  return op;
}

export async function getPref(profileId: string): Promise<GamePrefs> {
  const all = await readAllPrefs();
  return all[profileId] ?? {};
}

export async function setTrueStretch(
  profileId: string,
  on: boolean
): Promise<GamePrefs> {
  const all = await readAllPrefs();
  const current = all[profileId] ?? {};
  // Prune the field when turning off so the file stays clean.
  const next: GamePrefs = on
    ? { ...current, trueStretch: true }
    : Object.fromEntries(
        Object.entries(current).filter(([k]) => k !== 'trueStretch')
      ) as GamePrefs;
  const map: PrefsMap = { ...all, [profileId]: next };
  // Drop empty entries entirely.
  if (Object.keys(next).length === 0) delete map[profileId];
  await writeAllPrefs(map);
  return next;
}
