import { runPowerShell } from '../../core/powershell';
import type { TweakImplementation } from '../types';

/**
 * `bcdedit /set disabledynamictick yes`. Modern x86 systems support
 * "tickless" idle: the kernel programs the next timer interrupt for
 * exactly when the next scheduled work needs to run, instead of firing
 * one every quantum. It saves power but adds variability to the timer
 * cadence — the kernel reprograms the chip on every wake and the chip's
 * clock-domain crossing latency leaks into game frame timing.
 *
 * Disabling dynamic tick locks the timer to a fixed cadence. Slightly
 * higher idle wattage, materially smoother frame pacing under load.
 *
 * Boot-level setting: requires a restart to take effect.
 */
export const bootDisableDynamicTickTweak: TweakImplementation = {
  id: 'hardware.boot-disable-dynamic-tick',
  category: 'hardware',
  name: 'Dynamic tick kapat (boot)',
  description:
    "bcdedit /set disabledynamictick yes — kernel timer cadence'ı sabitler. Frame pacing'i düzeltir, karşılığında idle güç yükselir.",
  risk: 'moderate',
  reversible: true,
  requiresRestart: true,
  reference:
    'https://learn.microsoft.com/windows-hardware/drivers/devtest/bcdedit--set',
  apply: async () => {
    const r = await runPowerShell(`bcdedit /set disabledynamictick yes`, {
      timeoutMs: 8_000
    });
    return r.ok
      ? { ok: true, message: 'Dynamic tick kapatıldı (yeniden başlat)' }
      : { ok: false, message: 'bcdedit fail', details: r.stderr };
  },
  revert: async () => {
    const r = await runPowerShell(`bcdedit /deletevalue disabledynamictick`, {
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
    return r.ok && /disabledynamictick\s+Yes/i.test(r.stdout);
  }
};
