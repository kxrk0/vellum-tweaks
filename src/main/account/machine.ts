import { execFile } from 'node:child_process';
import { hostname } from 'node:os';
import { createHash, randomBytes } from 'node:crypto';
import { promisify } from 'node:util';
import { logger } from '../core/logger';

const exec = promisify(execFile);

let cached: string | null = null;
let cachedName: string | null = null;

async function readWindowsUuid(): Promise<string | null> {
  try {
    const { stdout } = await exec(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        '(Get-CimInstance -ClassName Win32_ComputerSystemProduct).UUID'
      ],
      { windowsHide: true, timeout: 4000 }
    );
    const uuid = stdout.trim();
    if (uuid && uuid !== '00000000-0000-0000-0000-000000000000') return uuid;
  } catch (err) {
    logger.warn('Failed to read Win32_ComputerSystemProduct.UUID:', err);
  }
  return null;
}

/**
 * Stable per-machine identifier. Combines the Windows hardware UUID with the
 * hostname, hashed so we never expose the raw UUID off-device.
 *
 * Falls back to a random hash on systems where the UUID is unavailable —
 * activations on such hosts won't survive an OS reinstall, which matches our
 * dashboard "Cihazı çıkar" recovery flow.
 */
export async function getMachineId(): Promise<string> {
  if (cached) return cached;
  const uuid = (await readWindowsUuid()) ?? randomBytes(16).toString('hex');
  const id = createHash('sha256').update(`${uuid}::${hostname()}`).digest('hex');
  cached = id;
  return id;
}

export function getMachineName(): string {
  if (cachedName) return cachedName;
  cachedName = hostname();
  return cachedName;
}

export function getOsVersion(): string {
  // Windows-only build; matches the existing systemHandlers convention.
  const ver = process.getSystemVersion?.() ?? '';
  return ver ? `Windows ${ver}` : 'Windows';
}
