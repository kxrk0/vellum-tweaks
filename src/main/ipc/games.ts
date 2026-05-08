import { app, dialog, ipcMain } from 'electron';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { IPC } from '@shared/ipc-channels';
import type { DetectedGame, GameProfile, GamePrefs } from '@shared/types';
import { logger } from '../core/logger';
import { GAME_PROFILES, findProfileById } from '../games/profiles';
import { detectGames } from '../games/detect';
import { boostAndPlay, cancelBoost } from '../games/boost';
import { readAllPrefs, setTrueStretch } from '../games/prefs';

const COVERS_DIR = path.join(app.getPath('userData'), 'covers');

async function ensureCoversDir(): Promise<void> {
  await fs.mkdir(COVERS_DIR, { recursive: true });
}

const MANUAL_GAMES = new Map<string, DetectedGame>();

let lastDetect: { ts: number; result: DetectedGame[] } | null = null;
const CACHE_MS = 60 * 60 * 1000; // 1h

async function detectCached(force: boolean): Promise<DetectedGame[]> {
  if (!force && lastDetect && Date.now() - lastDetect.ts < CACHE_MS) {
    return mergedWithManual(lastDetect.result);
  }
  const fresh = await detectGames();
  lastDetect = { ts: Date.now(), result: fresh };
  return mergedWithManual(fresh);
}

function mergedWithManual(detected: DetectedGame[]): DetectedGame[] {
  // Manual entries override auto-detected when profileId collides.
  const map = new Map<string, DetectedGame>();
  for (const g of detected) map.set(g.profileId, g);
  for (const g of MANUAL_GAMES.values()) map.set(g.profileId, g);
  return Array.from(map.values());
}

export function registerGamesHandlers(): void {
  ipcMain.handle(IPC.Games.ListProfiles, async (): Promise<GameProfile[]> => {
    return GAME_PROFILES;
  });

  ipcMain.handle(IPC.Games.Detect, async (_e, force?: boolean): Promise<DetectedGame[]> => {
    return detectCached(Boolean(force));
  });

  ipcMain.handle(
    IPC.Games.OpenExeDialog,
    async (): Promise<string | null> => {
      const r = await dialog.showOpenDialog({
        title: 'Oyun executable seç',
        properties: ['openFile'],
        filters: [{ name: 'Çalıştırılabilir', extensions: ['exe'] }]
      });
      if (r.canceled || r.filePaths.length === 0) return null;
      return r.filePaths[0]!;
    }
  );

  ipcMain.handle(
    IPC.Games.AddManual,
    async (
      _e,
      args: { profileId: string; executablePath: string }
    ): Promise<DetectedGame | { error: string }> => {
      const profile = findProfileById(args.profileId);
      if (!profile) return { error: 'profile_not_found' };
      try {
        const stat = await fs.stat(args.executablePath);
        if (!stat.isFile()) return { error: 'not_a_file' };
      } catch {
        return { error: 'file_missing' };
      }
      if (!args.executablePath.toLowerCase().endsWith('.exe')) {
        return { error: 'not_exe' };
      }
      const entry: DetectedGame = {
        profileId: profile.id,
        name: profile.name,
        installPath: path.dirname(args.executablePath),
        executablePath: args.executablePath,
        launchUri: null,
        source: 'manual'
      };
      MANUAL_GAMES.set(profile.id, entry);
      return entry;
    }
  );

  ipcMain.handle(IPC.Games.RemoveManual, async (_e, profileId: string): Promise<boolean> => {
    return MANUAL_GAMES.delete(profileId);
  });

  ipcMain.handle(
    IPC.Games.BoostAndPlay,
    async (
      _e,
      args: { profileId: string; sessionOnly: boolean }
    ): Promise<{ ok: boolean; error?: string }> => {
      const list = await detectCached(false);
      const game = list.find((g) => g.profileId === args.profileId);
      if (!game) return { ok: false, error: 'game_not_found' };
      // Run async; updates flow via OnBoostProgress events.
      boostAndPlay(game, args.sessionOnly).catch((err) => {
        logger.error('boostAndPlay threw:', err);
      });
      return { ok: true };
    }
  );

  ipcMain.handle(IPC.Games.CancelBoost, async (): Promise<void> => {
    cancelBoost();
  });

  /* === Custom cover art =================================================
     Users supply their own image (any PNG/JPG/WEBP they own or have rights
     to use) for any game card. We copy it to a per-app folder under
     userData/covers/{profileId}.{ext} so renders survive across sessions
     without depending on the user's original location. */

  ipcMain.handle(
    IPC.Games.OpenImageDialog,
    async (): Promise<string | null> => {
      const r = await dialog.showOpenDialog({
        title: 'Kapak görseli seç',
        properties: ['openFile'],
        filters: [
          { name: 'Görseller', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] }
        ]
      });
      if (r.canceled || r.filePaths.length === 0) return null;
      return r.filePaths[0]!;
    }
  );

  ipcMain.handle(
    IPC.Games.SetCover,
    async (
      _e,
      args: { profileId: string; sourcePath: string }
    ): Promise<{ ok: true; path: string } | { ok: false; error: string }> => {
      const profile = findProfileById(args.profileId);
      if (!profile) return { ok: false, error: 'profile_not_found' };
      try {
        const stat = await fs.stat(args.sourcePath);
        if (!stat.isFile()) return { ok: false, error: 'not_a_file' };
      } catch {
        return { ok: false, error: 'file_missing' };
      }
      const ext = path.extname(args.sourcePath).toLowerCase().replace('.', '') || 'png';
      if (!['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(ext)) {
        return { ok: false, error: 'bad_extension' };
      }
      await ensureCoversDir();
      // Sanitize profileId for filename safety (it's a known set anyway, but
      // belt-and-suspenders).
      const safeId = args.profileId.replace(/[^a-z0-9_-]/gi, '');
      // Remove any prior cover for this profile (different ext might exist).
      try {
        const existing = await fs.readdir(COVERS_DIR);
        for (const f of existing) {
          if (f.startsWith(`${safeId}.`)) {
            await fs.unlink(path.join(COVERS_DIR, f)).catch(() => undefined);
          }
        }
      } catch {
        /* dir might be empty */
      }
      const dest = path.join(COVERS_DIR, `${safeId}.${ext}`);
      await fs.copyFile(args.sourcePath, dest);
      return { ok: true, path: dest };
    }
  );

  ipcMain.handle(
    IPC.Games.RemoveCover,
    async (_e, profileId: string): Promise<boolean> => {
      const safeId = profileId.replace(/[^a-z0-9_-]/gi, '');
      try {
        const existing = await fs.readdir(COVERS_DIR);
        let removed = false;
        for (const f of existing) {
          if (f.startsWith(`${safeId}.`)) {
            await fs.unlink(path.join(COVERS_DIR, f));
            removed = true;
          }
        }
        return removed;
      } catch {
        return false;
      }
    }
  );

  ipcMain.handle(
    IPC.Games.ListCovers,
    async (): Promise<Record<string, string>> => {
      const out: Record<string, string> = {};
      try {
        const files = await fs.readdir(COVERS_DIR);
        for (const f of files) {
          const dot = f.lastIndexOf('.');
          if (dot < 1) continue;
          const profileId = f.slice(0, dot);
          if (findProfileById(profileId)) {
            out[profileId] = path.join(COVERS_DIR, f);
          }
        }
      } catch {
        /* dir doesn't exist yet — that's fine, no covers */
      }
      return out;
    }
  );

  ipcMain.handle(
    IPC.Games.ListPrefs,
    async (): Promise<Record<string, GamePrefs>> => {
      return readAllPrefs();
    }
  );

  ipcMain.handle(
    IPC.Games.SetTrueStretch,
    async (
      _e,
      args: { profileId: string; on: boolean }
    ): Promise<{ ok: true; prefs: GamePrefs } | { ok: false; error: string }> => {
      if (!findProfileById(args.profileId)) {
        return { ok: false, error: 'profile_not_found' };
      }
      const prefs = await setTrueStretch(args.profileId, args.on);
      return { ok: true, prefs };
    }
  );
}
