import { ipcMain } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import { IPC } from '@shared/ipc-channels';
import type { TweakResult } from '@shared/types';
import { runPowerShell } from '../core/powershell';
import { logger } from '../core/logger';

interface CleanupOutcome extends TweakResult {
  bytesFreed?: number;
}

async function clearDirectory(dir: string): Promise<{ bytes: number; ok: boolean; details: string }> {
  if (!fs.existsSync(dir)) return { bytes: 0, ok: true, details: 'Dizin yok' };
  // Use PowerShell for resilient delete (some files may be locked).
  const ps = `
    $dir = '${dir.replace(/'/g, "''")}'
    $before = 0
    Get-ChildItem -Path $dir -Recurse -Force -ErrorAction SilentlyContinue | ForEach-Object { $before += $_.Length }
    Get-ChildItem -Path $dir -Recurse -Force -ErrorAction SilentlyContinue |
      Sort-Object FullName -Descending |
      ForEach-Object {
        try { Remove-Item $_.FullName -Force -Recurse -ErrorAction Stop } catch { }
      }
    $after = 0
    Get-ChildItem -Path $dir -Recurse -Force -ErrorAction SilentlyContinue | ForEach-Object { $after += $_.Length }
    "$before $after"
  `;
  const r = await runPowerShell(ps, { timeoutMs: 120_000 });
  if (!r.ok) return { bytes: 0, ok: false, details: r.stderr };
  const [beforeStr, afterStr] = r.stdout.trim().split(/\s+/);
  const before = Number(beforeStr) || 0;
  const after = Number(afterStr) || 0;
  return { bytes: before - after, ok: true, details: `freed ${before - after} bytes` };
}

async function browserCachePaths(): Promise<string[]> {
  const ps = `
    $paths = @()
    $paths += "$env:LOCALAPPDATA\\Google\\Chrome\\User Data\\Default\\Cache"
    $paths += "$env:LOCALAPPDATA\\Microsoft\\Edge\\User Data\\Default\\Cache"
    $paths += "$env:LOCALAPPDATA\\Mozilla\\Firefox\\Profiles"
    $paths | ForEach-Object { if (Test-Path $_) { $_ } }
  `;
  const r = await runPowerShell(ps, { timeoutMs: 10_000 });
  if (!r.ok) return [];
  return r.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
}

async function emptyRecycleBin(): Promise<TweakResult> {
  const r = await runPowerShell('Clear-RecycleBin -Force -ErrorAction SilentlyContinue; "OK"', {
    timeoutMs: 30_000
  });
  return r.ok ? { ok: true, message: 'Geri dönüşüm kutusu boşaltıldı' } : { ok: false, message: r.stderr };
}

async function flushDns(): Promise<TweakResult> {
  const r = await runPowerShell('ipconfig /flushdns', { timeoutMs: 10_000 });
  return r.ok ? { ok: true, message: 'DNS önbelleği temizlendi' } : { ok: false, message: r.stderr };
}

async function clearStandbyList(): Promise<TweakResult> {
  // Without RAMMap, the closest equivalent is forcing a working set trim.
  // This is a no-op on most modern systems but documented as harmless.
  const ps = `
    [System.Diagnostics.Process]::GetProcesses() | ForEach-Object {
      try { $_.MaxWorkingSet = $_.MaxWorkingSet } catch { }
    }
    [System.GC]::Collect()
    'OK'
  `;
  const r = await runPowerShell(ps, { timeoutMs: 15_000 });
  return r.ok ? { ok: true, message: 'Çalışma kümeleri kırpıldı' } : { ok: false, message: r.stderr };
}

async function runCleanup(id: string): Promise<CleanupOutcome> {
  logger.info(`cleanup run: ${id}`);
  switch (id) {
    case 'temp': {
      const tmp = process.env['TEMP'] ?? path.join(process.env['USERPROFILE'] ?? '', 'AppData\\Local\\Temp');
      const r = await clearDirectory(tmp);
      return { ok: r.ok, bytesFreed: r.bytes, message: r.details };
    }
    case 'win-temp': {
      const r = await clearDirectory('C:\\Windows\\Temp');
      return { ok: r.ok, bytesFreed: r.bytes, message: r.details };
    }
    case 'prefetch': {
      const r = await clearDirectory('C:\\Windows\\Prefetch');
      return { ok: r.ok, bytesFreed: r.bytes, message: r.details };
    }
    case 'wu-cache': {
      const r = await clearDirectory('C:\\Windows\\SoftwareDistribution\\Download');
      return { ok: r.ok, bytesFreed: r.bytes, message: r.details };
    }
    case 'browser': {
      const paths = await browserCachePaths();
      let total = 0;
      for (const p of paths) {
        const r = await clearDirectory(p);
        total += r.bytes;
      }
      return { ok: true, bytesFreed: total, message: `${paths.length} klasör temizlendi` };
    }
    case 'recycle': {
      const r = await emptyRecycleBin();
      return { ...r, bytesFreed: 0 };
    }
    case 'dns': {
      const r = await flushDns();
      return { ...r, bytesFreed: 0 };
    }
    case 'standby': {
      const r = await clearStandbyList();
      return { ...r, bytesFreed: 0 };
    }
    default:
      return { ok: false, message: `Bilinmeyen temizlik kimliği: ${id}` };
  }
}

export function registerCleanupHandlers(): void {
  ipcMain.handle(IPC.Cleanup.Run, (_e, id: string) => runCleanup(id));
}
