import { promises as fs } from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import { runReg } from '../core/powershell';
import { logger } from '../core/logger';

/**
 * Per-exe Windows graphics overrides driven by Boost & Play.
 *
 * Windows surfaces a tiny per-application policy at
 * `HKCU\SOFTWARE\Microsoft\DirectX\UserGpuPreferences`. Each value name is
 * the full path to a game's executable; each value data is a semicolon-
 * delimited K=V string consumed by dxgkrnl when the app initializes its
 * presentation chain. Only three keys matter for gaming today:
 *
 *   GpuPreference            0=auto | 1=power-saving (iGPU) | 2=high-perf (dGPU)
 *   AutoHDREnable            0=off  | 1=force on
 *   VRROptimizationEnable    0=off  | 1=force on
 *
 * Boost flow:
 *   1. snapshotOverride(exe) returns the pre-existing value (or null if none)
 *   2. applyOverrides(exe, prefs) merges our wanted keys into the existing
 *      string and writes it back. Other keys are preserved untouched —
 *      Microsoft adds new ones (e.g. SwapEffectUpgradeEnable in Win11) that
 *      we shouldn't clobber.
 *   3. restoreOverride(exe, snapshot) puts the original back, or deletes the
 *      whole value if there was nothing there to begin with.
 *
 * Snapshot is written to disk so a Vellum crash mid-game can be recovered
 * on next boot — same pattern as dispconfig and registry scaling.
 */

const REG_PATH = 'HKCU\\SOFTWARE\\Microsoft\\DirectX\\UserGpuPreferences';

export interface GpuOverridePrefs {
  forceAutoHdr?: boolean;
  forceVrr?: boolean;
  forceHighPerfGpu?: boolean;
}

export interface GpuOverrideSnapshot {
  /** Full exe path used as the registry value name. */
  exePath: string;
  /** Original value data, or null if the entry didn't exist before apply. */
  originalValue: string | null;
}

function snapshotPath(): string {
  return path.join(app.getPath('userData'), 'gpu-overrides-pending.json');
}

async function writeSnapshot(snap: GpuOverrideSnapshot): Promise<void> {
  await fs.mkdir(path.dirname(snapshotPath()), { recursive: true });
  await fs.writeFile(snapshotPath(), JSON.stringify(snap), 'utf-8');
}

async function readSnapshot(): Promise<GpuOverrideSnapshot | null> {
  try {
    const raw = await fs.readFile(snapshotPath(), 'utf-8');
    return JSON.parse(raw) as GpuOverrideSnapshot;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      logger.warn('gpu-overrides snapshot read failed:', err);
    }
    return null;
  }
}

async function deleteSnapshot(): Promise<void> {
  try {
    await fs.unlink(snapshotPath());
  } catch {
    /* missing is fine */
  }
}

/**
 * Parse a UserGpuPreferences value string into a key→value map.
 * Format: "Key1=Value1;Key2=Value2;" with optional trailing semicolon.
 */
function parseOverride(raw: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const part of raw.split(';')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    out.set(trimmed.slice(0, eq), trimmed.slice(eq + 1));
  }
  return out;
}

function serializeOverride(kv: Map<string, string>): string {
  const parts: string[] = [];
  for (const [k, v] of kv) parts.push(`${k}=${v}`);
  // Match Microsoft's format which always ends with a trailing semicolon.
  return parts.length > 0 ? parts.join(';') + ';' : '';
}

/**
 * Read the current value at REG_PATH for the given exe path. Returns null
 * if the key or value doesn't exist. We use reg.exe through runReg because
 * that handles the 64-bit hive correctly without PS provider quirks.
 */
async function readCurrent(exePath: string): Promise<string | null> {
  const r = await runReg(['QUERY', REG_PATH, '/v', exePath, '/reg:64']);
  if (!r.ok) return null;
  // Output format:
  //   HKEY_CURRENT_USER\SOFTWARE\Microsoft\DirectX\UserGpuPreferences
  //       <exe path>    REG_SZ    <value data>
  const match = r.stdout.match(/REG_SZ\s+(.*?)(?:\r?\n|$)/);
  return match ? (match[1] ?? '').trim() : null;
}

async function writeCurrent(exePath: string, data: string): Promise<boolean> {
  const r = await runReg([
    'ADD',
    REG_PATH,
    '/v',
    exePath,
    '/t',
    'REG_SZ',
    '/d',
    data,
    '/f',
    '/reg:64'
  ]);
  return r.ok;
}

async function deleteCurrent(exePath: string): Promise<boolean> {
  const r = await runReg(['DELETE', REG_PATH, '/v', exePath, '/f', '/reg:64']);
  return r.ok;
}

/**
 * Snapshot the current value (if any) and write the merged override.
 * Returns the snapshot which the caller persists to disk for crash recovery.
 */
export async function applyOverrides(
  exePath: string,
  prefs: GpuOverridePrefs
): Promise<{ ok: boolean; snapshot: GpuOverrideSnapshot; error?: string }> {
  const original = await readCurrent(exePath);
  const kv = original ? parseOverride(original) : new Map<string, string>();

  // Merge — only set keys the user explicitly opted in for. Everything else
  // (including Microsoft fields we don't manage) is left as the OS had it.
  if (prefs.forceHighPerfGpu) kv.set('GpuPreference', '2');
  if (prefs.forceAutoHdr) kv.set('AutoHDREnable', '1');
  if (prefs.forceVrr) kv.set('VRROptimizationEnable', '1');

  const merged = serializeOverride(kv);
  const snapshot: GpuOverrideSnapshot = { exePath, originalValue: original };
  await writeSnapshot(snapshot);

  const ok = await writeCurrent(exePath, merged);
  if (!ok) {
    await deleteSnapshot();
    return { ok: false, snapshot, error: 'reg.exe write failed' };
  }
  logger.info(`GPU overrides applied for ${exePath}: ${merged}`);
  return { ok: true, snapshot };
}

export async function restoreOverride(
  snapshot: GpuOverrideSnapshot
): Promise<{ ok: boolean; error?: string }> {
  if (snapshot.originalValue === null) {
    // Nothing was there before — delete the value entirely.
    const ok = await deleteCurrent(snapshot.exePath);
    if (ok) logger.info(`GPU overrides removed for ${snapshot.exePath}`);
    return { ok };
  }
  const ok = await writeCurrent(snapshot.exePath, snapshot.originalValue);
  if (ok) {
    logger.info(
      `GPU overrides restored for ${snapshot.exePath}: ${snapshot.originalValue}`
    );
  }
  return { ok };
}

/**
 * On boot, recover from a snapshot left over by a Vellum crash mid-game.
 * Same defensive pattern as dispconfig recovery.
 */
export async function recoverPendingOverride(): Promise<void> {
  const snap = await readSnapshot();
  if (!snap) return;
  logger.info(`Found orphan gpu-overrides snapshot for ${snap.exePath} — restoring`);
  await restoreOverride(snap);
  await deleteSnapshot();
}

/**
 * Caller deletes the snapshot once revert is done so we don't try to
 * recover it on next boot.
 */
export async function clearSnapshot(): Promise<void> {
  await deleteSnapshot();
}
