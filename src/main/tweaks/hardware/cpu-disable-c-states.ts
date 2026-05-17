import { runPowerShell } from '../../core/powershell';
import type { TweakImplementation } from '../types';

const SUB_PROCESSOR = '54533251-82be-4824-96c1-47b60b740d00';
const IDLE_DISABLE = '5d76a2ca-e8c0-402f-a133-2158492d58ad';

/**
 * Disable processor idle promotion (C-states) on AC power. Stops the CPU
 * from entering deeper sleep states between scheduling slots, killing the
 * wake-up latency that occasionally surfaces as random 1-frame stutters.
 *
 * Costs idle power and thermal headroom — strictly a fixed-desktop tweak.
 */
export const cpuDisableCStatesTweak: TweakImplementation = {
  id: 'hardware.cpu-disable-c-states',
  category: 'hardware',
  name: 'CPU: C-state idle kapat',
  description:
    'AC modunda CPU idle state promosyonu kapatılır. Wake-up latency sıfırlanır; karşılığında idle güç + ısı artar.',
  risk: 'advanced',
  reversible: true,
  requiresRestart: false,
  apply: async () => {
    const ps = `
      powercfg -setacvalueindex SCHEME_CURRENT ${SUB_PROCESSOR} ${IDLE_DISABLE} 1
      powercfg -setactive SCHEME_CURRENT
      'OK'
    `;
    const r = await runPowerShell(ps, { timeoutMs: 10_000 });
    return r.ok
      ? { ok: true, message: 'C-state promosyonu kapatıldı (AC).' }
      : { ok: false, message: 'powercfg fail', details: r.stderr };
  },
  revert: async () => {
    const ps = `
      powercfg -setacvalueindex SCHEME_CURRENT ${SUB_PROCESSOR} ${IDLE_DISABLE} 0
      powercfg -setactive SCHEME_CURRENT
      'OK'
    `;
    const r = await runPowerShell(ps, { timeoutMs: 10_000 });
    return r.ok
      ? { ok: true, message: 'C-state idle promosyonu açıldı.' }
      : { ok: false, message: 'powercfg fail', details: r.stderr };
  },
  check: async () => {
    const ps = `
      $out = powercfg -query SCHEME_CURRENT ${SUB_PROCESSOR} ${IDLE_DISABLE}
      if ($out -match 'AC.*0x00000001') { 'YES' } else { 'NO' }
    `;
    const r = await runPowerShell(ps, { timeoutMs: 8_000 });
    return r.ok && /YES/.test(r.stdout);
  }
};
