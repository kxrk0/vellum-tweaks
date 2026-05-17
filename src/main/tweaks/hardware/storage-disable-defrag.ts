import { runPowerShell } from '../../core/powershell';
import type { TweakImplementation } from '../types';

/**
 * Disable the scheduled "Optimize Drives" task. On SSDs Windows already
 * skips real defragmentation and only runs TRIM, but the task still
 * spins up periodically and pokes every drive — wasted I/O on machines
 * that are pure-SSD or rely on third-party tools.
 */
export const storageDisableDefragTweak: TweakImplementation = {
  id: 'hardware.storage-disable-defrag',
  category: 'hardware',
  name: 'Storage: zamanlanmış defrag kapat',
  description:
    "Microsoft\\Defrag\\ScheduledDefrag görevi devre dışı kalır. SSD'lerde gereksiz I/O kapanır; HDD kullanıyorsan açık bırak.",
  risk: 'safe',
  reversible: true,
  requiresRestart: false,
  apply: async () => {
    const r = await runPowerShell(
      'schtasks /Change /TN "\\Microsoft\\Windows\\Defrag\\ScheduledDefrag" /Disable',
      { timeoutMs: 8_000 }
    );
    return r.ok
      ? { ok: true, message: 'Zamanlanmış defrag görevi kapatıldı.' }
      : { ok: false, message: 'schtasks fail', details: r.stderr };
  },
  revert: async () => {
    const r = await runPowerShell(
      'schtasks /Change /TN "\\Microsoft\\Windows\\Defrag\\ScheduledDefrag" /Enable',
      { timeoutMs: 8_000 }
    );
    return r.ok
      ? { ok: true, message: 'Zamanlanmış defrag görevi yeniden açıldı.' }
      : { ok: false, message: 'schtasks fail', details: r.stderr };
  },
  check: async () => {
    const r = await runPowerShell(
      'schtasks /Query /TN "\\Microsoft\\Windows\\Defrag\\ScheduledDefrag" /FO CSV /NH',
      { timeoutMs: 6_000 }
    );
    if (!r.ok) return false;
    return /Disabled/i.test(r.stdout);
  }
};
