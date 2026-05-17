import { runPowerShell } from '../../core/powershell';
import type { TweakImplementation } from '../types';

/**
 * `bcdedit /set useplatformclock false`.
 *
 * When `useplatformclock` is set, Windows uses the HPET (or whatever
 * platform timer firmware advertises) as the system performance counter.
 * HPET reads cost a memory-mapped MMIO round-trip — slow. Modern x86
 * CPUs expose an invariant TSC that's both accurate and ~100x faster,
 * but if some legacy install-time tool flipped useplatformclock on,
 * Windows will keep using HPET forever.
 *
 * Setting this to false explicitly steers Windows to TSC and shaves a
 * couple of microseconds off every QueryPerformanceCounter call — which
 * adds up to real frame-time savings in render-bound workloads. Reboot
 * required.
 */
export const bootDisablePlatformClockTweak: TweakImplementation = {
  id: 'hardware.boot-disable-platform-clock',
  category: 'hardware',
  name: 'Platform clock kapat (TSC tercih)',
  description:
    'bcdedit /set useplatformclock false — HPET yerine invariant TSC kullanılır. QPC çağrı maliyeti ~100x düşer.',
  risk: 'moderate',
  reversible: true,
  requiresRestart: true,
  reference:
    'https://learn.microsoft.com/windows-hardware/drivers/devtest/bcdedit--set',
  apply: async () => {
    const r = await runPowerShell(`bcdedit /set useplatformclock false`, {
      timeoutMs: 8_000
    });
    return r.ok
      ? { ok: true, message: 'Platform clock kapatıldı (yeniden başlat)' }
      : { ok: false, message: 'bcdedit fail', details: r.stderr };
  },
  revert: async () => {
    const r = await runPowerShell(`bcdedit /deletevalue useplatformclock`, {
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
    return r.ok && /useplatformclock\s+No/i.test(r.stdout);
  }
};
