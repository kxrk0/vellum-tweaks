import { runPowerShell } from '../../core/powershell';
import type { TweakImplementation } from '../types';

// Reference: https://learn.microsoft.com/powershell/module/mmagent/disable-mmagent
export const memoryCompressionTweak: TweakImplementation = {
  id: 'system.disable-memory-compression',
  category: 'system',
  name: 'Bellek sıkıştırmasını kapat (ileri)',
  description:
    'Windows belleği sıkıştırarak fizik RAM\'i daha verimli kullanır. Bol RAM\'li (32 GB+) sistemlerde kapatınca CPU yükü düşer ve fps daha tutarlı olabilir. Yeniden başlatma gerektirir.',
  risk: 'advanced',
  reversible: true,
  requiresRestart: true,
  reference:
    'https://learn.microsoft.com/powershell/module/mmagent/disable-mmagent',

  apply: async () => {
    const r = await runPowerShell('Disable-MMAgent -mc; "OK"', { timeoutMs: 15_000 });
    return r.ok && r.stdout.includes('OK')
      ? { ok: true, message: 'Bellek sıkıştırma kapatıldı (yeniden başlatma gerek)' }
      : { ok: false, message: r.stderr || r.stdout };
  },
  revert: async () => {
    const r = await runPowerShell('Enable-MMAgent -mc; "OK"', { timeoutMs: 15_000 });
    return r.ok && r.stdout.includes('OK')
      ? { ok: true, message: 'Bellek sıkıştırma açıldı (yeniden başlatma gerek)' }
      : { ok: false, message: r.stderr || r.stdout };
  },
  check: async () => {
    const r = await runPowerShell(
      "(Get-MMAgent).MemoryCompression",
      { timeoutMs: 10_000 }
    );
    return r.ok && /false/i.test(r.stdout);
  }
};
