import { runPowerShell } from '../../core/powershell';
import type { TweakImplementation } from '../types';

/**
 * `bcdedit /set tscsyncpolicy Enhanced`.
 *
 * On multi-socket / multi-die CPUs the TSC (Time Stamp Counter) on each
 * package can drift slightly. Windows' default sync policy is "Default" —
 * it syncs once at boot and trusts the chip to stay aligned. Enhanced
 * mode opts into more aggressive resyncing, which on modern desktops with
 * a single-die CPU is essentially free and on multi-package systems
 * removes a class of high-resolution-timer jitter.
 *
 * Boot setting; reboot required.
 */
export const bootTscSyncEnhancedTweak: TweakImplementation = {
  id: 'hardware.boot-tsc-sync-enhanced',
  category: 'hardware',
  name: 'TSC sync = Enhanced',
  description:
    "tscsyncpolicy Enhanced — TSC sayaçları arası drift'i kernel agresif resync eder. QueryPerformanceCounter hassasiyeti artar.",
  risk: 'moderate',
  reversible: true,
  requiresRestart: true,
  apply: async () => {
    const r = await runPowerShell(`bcdedit /set tscsyncpolicy Enhanced`, {
      timeoutMs: 8_000
    });
    return r.ok
      ? { ok: true, message: 'TSC sync Enhanced (yeniden başlat)' }
      : { ok: false, message: 'bcdedit fail', details: r.stderr };
  },
  revert: async () => {
    const r = await runPowerShell(`bcdedit /deletevalue tscsyncpolicy`, {
      timeoutMs: 8_000
    });
    return r.ok
      ? { ok: true, message: 'Varsayılana döndü' }
      : { ok: false, message: 'bcdedit fail', details: r.stderr };
  },
  check: async () => {
    const r = await runPowerShell(`bcdedit /enum '{current}'`, {
      timeoutMs: 6_000
    });
    return r.ok && /tscsyncpolicy\s+Enhanced/i.test(r.stdout);
  }
};
