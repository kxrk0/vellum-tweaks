import { app } from 'electron';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { logger } from './logger';

let cached: boolean | null = null;

export function isAdministrator(): boolean {
  if (cached !== null) return cached;
  if (process.platform !== 'win32') {
    cached = false;
    return cached;
  }
  try {
    // net session requires admin; non-zero exit means not admin.
    // Fast path via well-known Windows API would need a native module —
    // shelling out once at startup is acceptable.
    const result = require('node:child_process').spawnSync('net.exe', ['session'], {
      windowsHide: true,
      stdio: ['ignore', 'ignore', 'ignore']
    });
    cached = result.status === 0;
  } catch (err) {
    logger.warn('Admin check failed:', err);
    cached = false;
  }
  return cached;
}

export function relaunchAsAdmin(): void {
  if (process.platform !== 'win32') return;
  const exe = process.execPath;
  const args = process.argv.slice(1).filter((a) => a !== '--squirrel-firstrun');

  // Use PowerShell Start-Process with -Verb RunAs to trigger UAC prompt.
  const psArgs = [
    '-NoProfile',
    '-ExecutionPolicy',
    'Bypass',
    '-Command',
    `Start-Process -FilePath '${exe.replace(/'/g, "''")}' -ArgumentList @(${args
      .map((a) => `'${a.replace(/'/g, "''")}'`)
      .join(',')}) -Verb RunAs`
  ];

  const child = spawn('powershell.exe', psArgs, { detached: true, stdio: 'ignore', windowsHide: true });
  child.unref();
  logger.info('Relaunch-as-admin triggered.');
  setTimeout(() => app.quit(), 250);
}

export function currentUsername(): string {
  try {
    return os.userInfo().username;
  } catch {
    return 'unknown';
  }
}
