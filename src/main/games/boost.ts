import { promises as fs } from 'node:fs';
import { BrowserWindow, shell, app } from 'electron';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { getPref } from './prefs';
import { detectGpuVendor } from '../system/gpu-vendor';
import {
  readScalingSnapshot,
  applyFullScreenScaling,
  restoreScaling,
  type ScalingSnapshot
} from '../nvidia/scaling';
import { IPC } from '@shared/ipc-channels';
import type {
  BoostProgressEvent,
  DetectedGame,
  GameExitEvent
} from '@shared/types';
import { logger } from '../core/logger';
import { runPowerShell } from '../core/powershell';
import { getTweak } from '../tweaks/registry';
import { findProfileById } from './profiles';

function snapshotPath(): string {
  return path.join(app.getPath('userData'), 'nvidia-scaling-pending.json');
}

async function writeSnapshotFile(snap: ScalingSnapshot): Promise<void> {
  await fs.mkdir(path.dirname(snapshotPath()), { recursive: true });
  await fs.writeFile(snapshotPath(), JSON.stringify(snap), 'utf-8');
}

async function readSnapshotFile(): Promise<ScalingSnapshot | null> {
  try {
    const raw = await fs.readFile(snapshotPath(), 'utf-8');
    return JSON.parse(raw) as ScalingSnapshot;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      logger.warn('scaling snapshot read failed:', err);
    }
    return null;
  }
}

async function deleteSnapshotFile(): Promise<void> {
  try {
    await fs.unlink(snapshotPath());
  } catch {
    /* missing file is fine */
  }
}

interface ActiveBoost {
  profileId: string;
  appliedTweakIds: string[];
  /** When true, revert all `appliedTweakIds` after the game process exits. */
  sessionOnly: boolean;
  /** Process name we're polling for exit, e.g. "VALORANT-Win64-Shipping.exe". */
  watchExeName: string | null;
  watchTimer: ReturnType<typeof setInterval> | null;
  /** Time after which we stop waiting for the game process to appear (60s). */
  appearDeadline: number;
  /** Once the game process is observed at least once, we flip this to true so
   *  exit detection switches from "appear" to "disappear" semantics. */
  appeared: boolean;
  trueStretchActive: boolean;
}

let active: ActiveBoost | null = null;

function broadcastProgress(event: BoostProgressEvent): void {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send(IPC.Games.OnBoostProgress, event);
  }
}

function broadcastExit(event: GameExitEvent): void {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send(IPC.Games.OnGameExit, event);
  }
}

async function isProcessRunning(exeName: string): Promise<boolean> {
  // tasklist is faster than Get-Process for a single name match.
  const ps = `tasklist /FI "IMAGENAME eq ${exeName}" /NH /FO CSV | Select-Object -First 5`;
  const r = await runPowerShell(ps, { timeoutMs: 6_000 });
  if (!r.ok) return false;
  return r.stdout.toLowerCase().includes(exeName.toLowerCase());
}

function deriveExeName(game: DetectedGame): string | null {
  if (game.executablePath) return path.basename(game.executablePath);
  // Try to recover from the profile's exe-path detect rule.
  const profile = findProfileById(game.profileId);
  if (!profile) return null;
  const exeRule = profile.detect.find((d) => d.kind === 'exe-path');
  return exeRule && exeRule.kind === 'exe-path' ? exeRule.exe : null;
}

async function revertAppliedTweaks(ids: string[]): Promise<number> {
  let reverted = 0;
  for (const id of ids) {
    const t = getTweak(id);
    if (!t) continue;
    try {
      const r = await t.revert();
      if (r.ok) reverted += 1;
    } catch (err) {
      logger.warn(`Revert failed for ${id}:`, err);
    }
  }
  return reverted;
}

async function revertTrueStretchIfActive(): Promise<void> {
  const snap = await readSnapshotFile();
  if (!snap) return;
  const r = await restoreScaling(snap);
  if (!r.ok) {
    logger.warn(`True Stretch restore: ${r.restored} restored, ${r.failed} failed`);
  } else {
    logger.info('True Stretch restored');
  }
  await deleteSnapshotFile();
}

function clearActive(): void {
  if (active?.watchTimer) clearInterval(active.watchTimer);
  active = null;
}

/**
 * Apply a profile's tweaks sequentially, then launch the game. If
 * `sessionOnly` is set, we install a watcher that polls for the game's
 * executable exiting and reverts the applied tweaks at that point.
 */
export async function boostAndPlay(
  game: DetectedGame,
  sessionOnly: boolean
): Promise<void> {
  if (active) {
    broadcastProgress({
      phase: 'error',
      message: 'Zaten bir oyun boost akışı çalışıyor.'
    });
    return;
  }

  const profile = findProfileById(game.profileId);
  if (!profile) {
    broadcastProgress({
      phase: 'error',
      message: `Profil bulunamadı: ${game.profileId}`
    });
    return;
  }

  const tweakIds = profile.tweakIds.filter((id) => Boolean(getTweak(id)));
  if (tweakIds.length === 0) {
    broadcastProgress({
      phase: 'error',
      message: 'Bu profilde uygulanabilir tweak yok.'
    });
    return;
  }

  active = {
    profileId: profile.id,
    appliedTweakIds: [],
    sessionOnly,
    watchExeName: deriveExeName(game),
    watchTimer: null,
    appearDeadline: Date.now() + 60_000,
    appeared: false,
    trueStretchActive: false
  };

  // True Stretch — apply NVIDIA scaling override before tweak chain.
  // Snapshot goes to disk so an app crash doesn't leave the user stuck
  // in stretched state forever.
  try {
    if (sessionOnly) {
      const vendor = await detectGpuVendor();
      const wantsStretch = (await getPref(profile.id)).trueStretch === true;
      if (vendor === 'nvidia' && wantsStretch) {
        const snap = await readScalingSnapshot();
        if (Object.keys(snap.monitors).length > 0) {
          await writeSnapshotFile(snap);
          const r = await applyFullScreenScaling();
          if (r.ok && r.affected > 0) {
            active.trueStretchActive = true;
            logger.info(`True Stretch applied to ${r.affected} monitor(s)`);
          } else {
            logger.warn('True Stretch apply failed:', r.error);
            await deleteSnapshotFile();
          }
        }
      }
    }
  } catch (err) {
    logger.warn('True Stretch apply threw:', err);
    await deleteSnapshotFile();
  }

  broadcastProgress({ phase: 'starting', total: tweakIds.length });

  // Apply tweaks sequentially with progress updates.
  for (let i = 0; i < tweakIds.length; i += 1) {
    const id = tweakIds[i]!;
    const t = getTweak(id);
    if (!t) continue;
    try {
      const r = await t.apply();
      if (r.ok) {
        active.appliedTweakIds.push(id);
      }
      broadcastProgress({
        phase: 'tweak-applied',
        index: i + 1,
        total: tweakIds.length,
        tweakId: id,
        ok: r.ok
      });
    } catch (err) {
      logger.warn(`Tweak ${id} apply threw:`, err);
      broadcastProgress({
        phase: 'tweak-applied',
        index: i + 1,
        total: tweakIds.length,
        tweakId: id,
        ok: false
      });
    }
  }

  // Launch the game.
  const launchMethod: 'uri' | 'exe' = game.launchUri ? 'uri' : 'exe';
  broadcastProgress({ phase: 'launching', method: launchMethod });
  let launched = false;
  if (game.launchUri) {
    try {
      await shell.openExternal(game.launchUri);
      launched = true;
    } catch (err) {
      logger.warn('shell.openExternal failed, falling back to exe:', err);
    }
  }
  if (!launched && game.executablePath) {
    try {
      const child = spawn(game.executablePath, [], {
        detached: true,
        stdio: 'ignore',
        cwd: path.dirname(game.executablePath)
      });
      child.unref();
      launched = true;
    } catch (err) {
      logger.error('spawn game exe failed:', err);
    }
  }

  if (!launched) {
    broadcastProgress({ phase: 'error', message: 'Oyun başlatılamadı.' });
    if (active) {
      // Roll back any tweaks we just applied so we don't leave the system in a
      // mid-applied state.
      await revertAppliedTweaks(active.appliedTweakIds);
      await revertTrueStretchIfActive();
      clearActive();
    }
    return;
  }

  broadcastProgress({ phase: 'launched' });

  // If the user asked for session-only, install the exit watcher.
  if (sessionOnly && active && active.watchExeName) {
    const exeName = active.watchExeName;
    active.watchTimer = setInterval(async () => {
      if (!active) return;
      const running = await isProcessRunning(exeName);
      if (running) {
        active.appeared = true;
        return;
      }
      // If we never observed the process running, give it some more time
      // (slow launchers can take 30-60s).
      if (!active.appeared && Date.now() < active.appearDeadline) {
        return;
      }
      // Either we saw it and now it's gone, or it never came up — either way
      // the boost session is over.
      const idsToRevert = [...active.appliedTweakIds];
      const wasAppeared = active.appeared;
      clearActive();
      const reverted = await revertAppliedTweaks(idsToRevert);
      await revertTrueStretchIfActive();
      broadcastExit(
        wasAppeared
          ? { reason: 'normal', revertedCount: reverted }
          : { reason: 'error', message: 'Oyun process gözlemlenemedi, tweakler geri alındı.' }
      );
    }, 6_000);
  } else {
    // No session tracking — leave tweaks in place.
    broadcastExit({ reason: 'no-revert' });
    clearActive();
  }
}

export function cancelBoost(): void {
  if (!active) return;
  const ids = [...active.appliedTweakIds];
  clearActive();
  void revertAppliedTweaks(ids).then(async (n) => {
    // Defense in depth: a thrown revert helper must not silently swallow
    // the broadcastExit — otherwise the renderer is stuck in a boosting
    // UI state with no recovery path.
    await revertTrueStretchIfActive().catch((err) =>
      logger.warn('cancelBoost: True Stretch revert threw:', err)
    );
    broadcastExit({ reason: 'normal', revertedCount: n });
  });
}

/**
 * If Vellum was killed mid-game, the scaling snapshot file may still
 * exist on disk. On next boot, restore from it so the user isn't stuck
 * in Full-Screen scaling forever.
 *
 * This is the authoritative orphan handler — it runs once on app ready,
 * before any new boost can begin. The same `revertTrueStretchIfActive`
 * call that fires during normal boost cleanup paths is defense-in-depth
 * (it'll find no file to read after this runs).
 */
export async function recoverPendingScalingSnapshot(): Promise<void> {
  const snap = await readSnapshotFile();
  if (!snap) return;
  logger.info('Found orphan scaling snapshot — restoring');
  const r = await restoreScaling(snap);
  if (!r.ok) {
    logger.warn(`Orphan restore: ${r.restored} restored, ${r.failed} failed`);
  }
  await deleteSnapshotFile();
}
