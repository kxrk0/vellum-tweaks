import { app, ipcMain, shell } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { TweakResult, TweakWithStatus } from '@shared/types';
import { allTweaks, getTweak } from '../tweaks/registry';
import { isMarkedApplied, listApplied, markApplied, markReverted } from '../tweaks/state';
import { backupRoot, createRestorePoint } from '../core/backup';
import { logger } from '../core/logger';
import { computeVerdict } from '../analyzer';

async function listWithStatus(): Promise<TweakWithStatus[]> {
  const out: TweakWithStatus[] = [];
  for (const t of allTweaks()) {
    let available = true;
    let unavailableReason: string | undefined;
    if (t.isAvailable) {
      const a = await t.isAvailable();
      available = a.available;
      unavailableReason = a.reason;
    }
    let applied: boolean;
    if (t.check) {
      try {
        applied = await t.check();
      } catch {
        applied = isMarkedApplied(t.id);
      }
    } else {
      applied = isMarkedApplied(t.id);
    }
    const { verdict, reason } = await computeVerdict(t, {
      applied,
      available,
      unavailableReason
    });
    out.push({
      id: t.id,
      category: t.category,
      name: t.name,
      description: t.description,
      risk: t.risk,
      reversible: t.reversible,
      requiresRestart: t.requiresRestart,
      reference: t.reference,
      tier: t.tier,
      subcategory: t.subcategory,
      warning: t.warning,
      recommended: t.recommended,
      applied,
      available,
      unavailableReason,
      verdict,
      verdictReason: reason
    });
  }
  return out;
}

/**
 * Wall-clock of the last successful restore-point creation in this session.
 * Windows itself throttles `Checkpoint-Computer` to once per 24h by default
 * (governed by SystemRestorePointCreationFrequency), so back-to-back advanced
 * tweaks already share one snapshot at the OS level. We track ours
 * independently so a) we don't waste the 5-15s call when we know it'll be
 * throttled and b) we can be explicit in logs about which tweak triggered
 * the snapshot. Resets on app restart — fresh session, fresh checkpoint.
 */
let lastRestorePointAt = 0;
const RESTORE_POINT_DEBOUNCE_MS = 60 * 60_000;

/**
 * Best-effort pre-tweak system restore point. Called only for 'advanced' risk
 * tweaks — those are the ones with realistic BSOD / hang potential (MSI mode,
 * C-states off, mitigations off). Failure is non-blocking: System Protection
 * is disabled by default on many Windows editions, and we don't want to gate
 * the tweak behind a feature most users haven't enabled. createRestorePoint
 * already logs failures; we surface success in the apply log line.
 */
async function maybeCreateRestorePoint(tweakName: string, risk: string): Promise<boolean> {
  if (risk !== 'advanced') return false;
  if (Date.now() - lastRestorePointAt < RESTORE_POINT_DEBOUNCE_MS) {
    logger.info(`Restore point: skipped (recent within ${RESTORE_POINT_DEBOUNCE_MS / 60_000}m)`);
    return false;
  }
  const ok = await createRestorePoint(`Vellum: ${tweakName}`);
  if (ok) {
    lastRestorePointAt = Date.now();
    logger.info(`Restore point created before applying advanced tweak: ${tweakName}`);
  }
  return ok;
}

async function applyOne(id: string): Promise<TweakResult> {
  const t = getTweak(id);
  if (!t) return { ok: false, message: `Bilinmeyen tweak: ${id}` };
  logger.info(`apply: ${id}`);
  try {
    await maybeCreateRestorePoint(t.name, t.risk);
    const r = await t.apply();
    if (r.ok) markApplied(id);
    return r;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    logger.error(`apply ${id} failed:`, msg);
    return { ok: false, message: msg };
  }
}

async function revertOne(id: string): Promise<TweakResult> {
  const t = getTweak(id);
  if (!t) return { ok: false, message: `Bilinmeyen tweak: ${id}` };
  logger.info(`revert: ${id}`);
  try {
    const r = await t.revert();
    if (r.ok) markReverted(id);
    return r;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    logger.error(`revert ${id} failed:`, msg);
    return { ok: false, message: msg };
  }
}

async function checkOne(id: string): Promise<boolean> {
  const t = getTweak(id);
  if (!t || !t.check) return false;
  try {
    return await t.check();
  } catch {
    return false;
  }
}

async function revertAll(): Promise<TweakResult> {
  const ids = listApplied();
  let ok = 0;
  for (const id of ids) {
    const r = await revertOne(id);
    if (r.ok) ok += 1;
  }
  return { ok: true, message: `${ok}/${ids.length} tweak geri alındı` };
}

export function registerTweakHandlers(): void {
  ipcMain.handle(IPC.Tweaks.List, () => listWithStatus());
  ipcMain.handle(IPC.Tweaks.Apply, (_e, id: string) => applyOne(id));
  ipcMain.handle(IPC.Tweaks.Revert, (_e, id: string) => revertOne(id));
  ipcMain.handle(IPC.Tweaks.Check, (_e, id: string) => checkOne(id));
  ipcMain.handle(IPC.Tweaks.RevertAll, () => revertAll());
  ipcMain.handle(IPC.Tweaks.OpenBackupFolder, () => shell.openPath(backupRoot()));
  // Touch app to keep imports clean.
  void app;
}
