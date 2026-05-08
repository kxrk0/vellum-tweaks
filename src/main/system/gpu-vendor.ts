import { runPowerShell } from '../core/powershell';
import type { SystemInfo } from '@shared/types';
import { logger } from '../core/logger';

type Vendor = SystemInfo['gpuVendor'];

let cached: Vendor | null = null;

/**
 * Classify the active GPU(s) by name string. Hybrid laptops can have
 * both Intel and NVIDIA — we prefer NVIDIA since that's what the user
 * cares about for True Stretch and other vendor-gated features.
 *
 * Result is cached for the lifetime of the main process. GPU vendor
 * doesn't change without a reboot.
 */
export async function detectGpuVendor(): Promise<Vendor> {
  if (cached !== null) return cached;
  const r = await runPowerShell(
    `(Get-CimInstance Win32_VideoController).Name -join ';'`,
    { timeoutMs: 8_000 }
  );
  if (!r.ok) {
    logger.warn('GPU vendor detection failed:', r.stderr);
    cached = 'other';
    return cached;
  }
  const names = r.stdout.toLowerCase();
  // Order matters — NVIDIA wins on hybrid systems.
  if (/(nvidia|geforce|rtx|gtx|quadro)/.test(names)) cached = 'nvidia';
  else if (/(amd|radeon|\brx \d|\brx\d)/.test(names)) cached = 'amd';
  else if (/(intel|iris|uhd graphics|hd graphics)/.test(names)) cached = 'intel';
  else cached = 'other';
  logger.info(`GPU vendor detected: ${cached} (raw: ${names.trim()})`);
  return cached;
}
