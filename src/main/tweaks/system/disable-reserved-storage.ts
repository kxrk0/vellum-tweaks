import { runPowerShell } from '../../core/powershell';
import type { TweakImplementation } from '../types';

/**
 * Toggle Windows 11 "Reserved Storage" off via DISM.
 *
 * Win11 reserves ~7-10 GB of the system drive specifically for staged
 * updates, language packs, and OS components. On small SSDs (256 GB
 * laptops, gaming handhelds) this matters: turning it off frees the
 * reservation back to general use, AND Windows stops doing periodic
 * "compact-and-stage" maintenance against that reserved area, which is
 * one of the more visible background-DPC offenders on idle systems.
 *
 * Implementation goes through DISM:
 *   apply  → DISM /Online /Set-ReservedStorageState /State:Disabled
 *   revert → DISM /Online /Set-ReservedStorageState /State:Enabled
 *   check  → DISM /Online /Get-ReservedStorageState parses the output
 *
 * Disabled is rejected if a feature update is currently staged; in that
 * case the apply call surfaces the DISM error message verbatim.
 */
export const disableReservedStorageTweak: TweakImplementation = {
  id: 'system.disable-reserved-storage',
  category: 'system',
  name: 'Reserved Storage kapat',
  description:
    "Win11'in özelliği güncellemeleri için ayırdığı ~7-10 GB rezervasyon kalkar. Disk geri kazanılır, idle DPC dalgaları azalır.",
  risk: 'safe',
  reversible: true,
  requiresRestart: false,
  reference:
    'https://learn.microsoft.com/windows-hardware/manufacture/desktop/dism-reserved-storage-options',
  apply: async () => {
    const r = await runPowerShell(
      'DISM /Online /Set-ReservedStorageState /State:Disabled',
      { timeoutMs: 30_000 }
    );
    if (r.ok) {
      return { ok: true, message: 'Reserved Storage kapatıldı' };
    }
    // DISM may refuse if a feature update is staged. Pass the message through.
    const reason = (r.stderr || r.stdout || '').slice(-500).trim();
    return {
      ok: false,
      message: 'DISM Reserved Storage kapatma reddedildi',
      details: reason
    };
  },
  revert: async () => {
    const r = await runPowerShell(
      'DISM /Online /Set-ReservedStorageState /State:Enabled',
      { timeoutMs: 30_000 }
    );
    return r.ok
      ? { ok: true, message: 'Reserved Storage yeniden açıldı' }
      : { ok: false, message: 'DISM fail', details: r.stderr || r.stdout };
  },
  check: async () => {
    const r = await runPowerShell(
      'DISM /Online /Get-ReservedStorageState',
      { timeoutMs: 15_000 }
    );
    if (!r.ok) return false;
    // Output line: "Reserved Storage State : Disabled" (or Enabled).
    return /State\s*:\s*Disabled/i.test(r.stdout);
  }
};
