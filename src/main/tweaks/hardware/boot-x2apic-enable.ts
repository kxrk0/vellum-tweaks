import { runPowerShell } from '../../core/powershell';
import type { TweakImplementation } from '../types';

/**
 * `bcdedit /set x2apicpolicy Enable`.
 *
 * x2APIC is the modern interrupt controller mode; it routes IRQs via MSR
 * registers instead of the legacy memory-mapped APIC, which lowers the
 * cost of every interrupt delivery. Most CPUs since Nehalem support it
 * but Windows defaults to letting firmware decide — and a lot of OEM
 * BIOSes ship with it disabled for legacy compatibility.
 *
 * Forcing Enable shaves a small but measurable amount of DPC latency on
 * machines that were running in xAPIC compat mode without realizing it.
 * Boot setting; reboot required.
 */
export const bootX2apicEnableTweak: TweakImplementation = {
  id: 'hardware.boot-x2apic-enable',
  category: 'hardware',
  name: 'x2APIC etkinleştir (boot)',
  description:
    'bcdedit /set x2apicpolicy Enable — modern interrupt controller modu zorlanır. DPC delivery cost\'u düşer.',
  risk: 'moderate',
  reversible: true,
  requiresRestart: true,
  apply: async () => {
    const r = await runPowerShell(`bcdedit /set x2apicpolicy Enable`, {
      timeoutMs: 8_000
    });
    return r.ok
      ? { ok: true, message: 'x2APIC zorlandı (yeniden başlat)' }
      : { ok: false, message: 'bcdedit fail', details: r.stderr };
  },
  revert: async () => {
    const r = await runPowerShell(`bcdedit /deletevalue x2apicpolicy`, {
      timeoutMs: 8_000
    });
    return r.ok
      ? { ok: true, message: 'BIOS varsayılanına döndü' }
      : { ok: false, message: 'bcdedit fail', details: r.stderr };
  },
  check: async () => {
    const r = await runPowerShell(`bcdedit /enum '{current}'`, {
      timeoutMs: 6_000
    });
    return r.ok && /x2apicpolicy\s+Enable/i.test(r.stdout);
  }
};
