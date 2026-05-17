import { app } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import { runReg, runPowerShell } from './powershell';
import { logger } from './logger';

function backupDir(): string {
  const dir = path.join(app.getPath('userData'), 'backups');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function timestamp(): string {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

/**
 * Export a registry key to a .reg file before changing it. If the key does not
 * exist (e.g. tweak creates it), we still write a tombstone so revert can
 * delete it.
 */
export async function backupRegistryKey(keyPath: string, label: string): Promise<string> {
  const safeLabel = label.replace(/[^a-z0-9._-]/gi, '_');
  const file = path.join(backupDir(), `${safeLabel}.${timestamp()}.reg`);
  const result = await runReg(['EXPORT', keyPath, file, '/y']);
  if (!result.ok) {
    fs.writeFileSync(
      file,
      `; key not present at backup time\n; ${keyPath}\nWindows Registry Editor Version 5.00\n`,
      'utf-8'
    );
  }
  logger.info(`Registry backup written: ${file}`);
  return file;
}

export async function backupMultipleKeys(keys: string[], label: string): Promise<string[]> {
  const results: string[] = [];
  for (const k of keys) {
    results.push(await backupRegistryKey(k, label));
  }
  return results;
}

export function backupRoot(): string {
  return backupDir();
}

/**
 * Save arbitrary JSON state for non-registry tweaks (e.g. service start types).
 */
export function backupJson(label: string, data: unknown): string {
  const safeLabel = label.replace(/[^a-z0-9._-]/gi, '_');
  const file = path.join(backupDir(), `${safeLabel}.${timestamp()}.json`);
  fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf-8');
  return file;
}

/**
 * Best-effort system restore point. Many editions of Windows have System
 * Protection disabled by default — we try, and just log on failure.
 */
export async function createRestorePoint(description: string): Promise<boolean> {
  const ps = `try { Checkpoint-Computer -Description '${description.replace(/'/g, "''")}' -RestorePointType 'MODIFY_SETTINGS' -ErrorAction Stop; 'OK' } catch { 'FAIL: ' + $_.Exception.Message }`;
  const r = await runPowerShell(ps, { timeoutMs: 60_000 });
  const ok = r.ok && r.stdout.includes('OK');
  if (!ok) logger.warn(`Restore point creation skipped: ${r.stdout || r.stderr}`);
  return ok;
}
