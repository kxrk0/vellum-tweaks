import { app, ipcMain, shell } from 'electron';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { IPC } from '@shared/ipc-channels';
import type { SystemInfo, SystemUsage, TweakResult } from '@shared/types';
import { isAdministrator } from '../core/elevation';
import { createRestorePoint } from '../core/backup';
import { detectGpuVendor } from '../system/gpu-vendor';

interface CpuSnapshot {
  idle: number;
  total: number;
}

let lastCpu: CpuSnapshot | null = null;

function readCpuSnapshot(): CpuSnapshot {
  let idle = 0;
  let total = 0;
  for (const c of os.cpus()) {
    for (const t of Object.values(c.times)) total += t;
    idle += c.times.idle;
  }
  return { idle, total };
}

function sampleUsage(): SystemUsage {
  const current = readCpuSnapshot();
  let cpuPercent = 0;
  if (lastCpu) {
    const idleDiff = current.idle - lastCpu.idle;
    const totalDiff = current.total - lastCpu.total;
    cpuPercent = totalDiff > 0 ? Math.max(0, Math.min(100, (1 - idleDiff / totalDiff) * 100)) : 0;
  }
  lastCpu = current;
  const memTotal = os.totalmem();
  const memFree = os.freemem();
  const memUsed = memTotal - memFree;
  return {
    cpuPercent,
    memUsedGb: Math.round((memUsed / 1024 ** 3) * 10) / 10,
    memTotalGb: Math.round((memTotal / 1024 ** 3) * 10) / 10,
    memPercent: Math.round((memUsed / memTotal) * 100)
  };
}

const execFileAsync = promisify(execFile);

async function detectGpu(): Promise<string> {
  if (process.platform !== 'win32') return 'unknown';
  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-Command',
        "(Get-CimInstance Win32_VideoController | Select-Object -First 1 -ExpandProperty Name)"
      ],
      { timeout: 5000, windowsHide: true }
    );
    return stdout.trim() || 'unknown';
  } catch {
    return 'unknown';
  }
}

async function detectWindowsVersion(): Promise<string> {
  if (process.platform !== 'win32') return os.release();
  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-Command',
        "(Get-CimInstance Win32_OperatingSystem).Caption + ' (build ' + [System.Environment]::OSVersion.Version.Build + ')'"
      ],
      { timeout: 5000, windowsHide: true }
    );
    return stdout.trim() || os.release();
  } catch {
    return os.release();
  }
}

export function registerSystemHandlers(): void {
  ipcMain.handle(IPC.System.GetInfo, async (): Promise<SystemInfo> => {
    const cpus = os.cpus();
    const cpuModel = cpus[0]?.model.trim() ?? 'unknown';
    const totalMemoryGb = Math.round((os.totalmem() / 1024 ** 3) * 10) / 10;
    const [gpu, windowsVersion, gpuVendor] = await Promise.all([
      detectGpu(),
      detectWindowsVersion(),
      detectGpuVendor()
    ]);

    return {
      cpuModel,
      totalMemoryGb,
      gpu,
      windowsVersion,
      uptimeSeconds: os.uptime(),
      isAdministrator: isAdministrator(),
      appVersion: app.getVersion(),
      gpuVendor
    };
  });

  ipcMain.handle(IPC.System.OpenLogFolder, async () => {
    await shell.openPath(path.join(app.getPath('userData'), 'logs'));
  });

  ipcMain.handle(IPC.System.GetUsage, (): SystemUsage => sampleUsage());

  ipcMain.handle(
    IPC.System.CreateRestorePoint,
    async (_e, description: string): Promise<TweakResult> => {
      const ok = await createRestorePoint(description);
      return ok
        ? { ok: true, message: 'Geri yükleme noktası oluşturuldu' }
        : {
            ok: false,
            message:
              'Geri yükleme noktası oluşturulamadı. Sistem koruması kapalı olabilir veya 24 saat içinde başka bir nokta oluşturuldu.'
          };
    }
  );
}
