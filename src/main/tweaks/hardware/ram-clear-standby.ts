import { runPowerShell } from '../../core/powershell';
import type { TweakImplementation } from '../types';

/**
 * One-shot: kick the kernel into running its idle-task pass. This causes
 * standby memory to be reclaimed for active processes and trims the
 * working set of misbehaving services. It's the lightweight equivalent
 * of restarting the machine without actually doing so.
 */
export const ramClearStandbyTweak: TweakImplementation = {
  id: 'hardware.ram-clear-standby',
  category: 'hardware',
  name: 'RAM: standby listesini temizle',
  description:
    'rundll32.exe advapi32.dll,ProcessIdleTasks — kernel idle pass tetiklenir, standby memory geri alınır.',
  risk: 'safe',
  reversible: false,
  requiresRestart: false,
  apply: async () => {
    const r = await runPowerShell(
      'rundll32.exe advapi32.dll,ProcessIdleTasks',
      { timeoutMs: 30_000 }
    );
    return r.ok
      ? { ok: true, message: 'Idle pass tamamlandı, standby boşaltıldı.' }
      : { ok: false, message: 'Komut başarısız', details: r.stderr };
  },
  revert: async () => ({
    ok: true,
    message: 'Bu işlem geri alınamaz (one-shot bellek temizleme).'
  }),
  check: async () => false
};
