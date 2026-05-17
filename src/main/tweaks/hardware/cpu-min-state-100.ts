import { runPowerShell } from '../../core/powershell';
import type { TweakImplementation } from '../types';

/**
 * Powercfg: minimum processor state = 100% on AC power. Forces the CPU
 * to sit at its boost clock instead of dynamically clocking down between
 * frames. Trades idle power for consistent frame pacing.
 *
 * AC-only; we don't touch DC (battery) so laptops still throttle when
 * unplugged.
 */
const SUB_PROCESSOR = '54533251-82be-4824-96c1-47b60b740d00';
const PROCTHROTTLEMIN = '893dee8e-2bef-41e0-89c6-b55d0929964c';

export const cpuMinState100Tweak: TweakImplementation = {
  id: 'hardware.cpu-min-state-100',
  category: 'hardware',
  name: 'CPU: minimum durum %100',
  description:
    "AC güçte minimum işlemci durumu %100'e çekilir. Boost saati hep aktif, frame pacing daha kararlı.",
  risk: 'moderate',
  reversible: true,
  requiresRestart: false,
  apply: async () => {
    const ps = `
      powercfg -setacvalueindex SCHEME_CURRENT ${SUB_PROCESSOR} ${PROCTHROTTLEMIN} 100
      powercfg -setactive SCHEME_CURRENT
      'OK'
    `;
    const r = await runPowerShell(ps, { timeoutMs: 10_000 });
    return r.ok
      ? { ok: true, message: 'AC min state = 100%' }
      : { ok: false, message: 'powercfg fail', details: r.stderr };
  },
  revert: async () => {
    const ps = `
      powercfg -setacvalueindex SCHEME_CURRENT ${SUB_PROCESSOR} ${PROCTHROTTLEMIN} 5
      powercfg -setactive SCHEME_CURRENT
      'OK'
    `;
    const r = await runPowerShell(ps, { timeoutMs: 10_000 });
    return r.ok
      ? { ok: true, message: 'AC min state = 5% (varsayılan)' }
      : { ok: false, message: 'powercfg fail', details: r.stderr };
  },
  check: async () => {
    const ps = `
      $out = powercfg -query SCHEME_CURRENT ${SUB_PROCESSOR} ${PROCTHROTTLEMIN}
      if ($out -match 'AC.*0x00000064') { 'YES' } else { 'NO' }
    `;
    const r = await runPowerShell(ps, { timeoutMs: 8_000 });
    return r.ok && /YES/.test(r.stdout);
  }
};
