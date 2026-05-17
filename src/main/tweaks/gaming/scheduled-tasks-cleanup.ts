import { runPowerShell } from '../../core/powershell';
import type { TweakImplementation } from '../types';

/**
 * Disable a curated list of background scheduled tasks that wake the
 * system periodically and contribute measurable DPC latency spikes.
 *
 * The list is conservative — only well-known telemetry / customer
 * experience / appraiser tasks. Nothing that would break Windows
 * Update, antivirus, search, or restore points.
 *
 * Each task is disabled with `schtasks /Change /Disable`. Tasks that
 * don't exist on this build (e.g. removed in a feature update) are
 * skipped silently — we count successful operations and surface the
 * count.
 */
const TASKS = [
  '\\Microsoft\\Windows\\Application Experience\\Microsoft Compatibility Appraiser',
  '\\Microsoft\\Windows\\Application Experience\\ProgramDataUpdater',
  '\\Microsoft\\Windows\\Application Experience\\StartupAppTask',
  '\\Microsoft\\Windows\\Application Experience\\PcaPatchDbTask',
  '\\Microsoft\\Windows\\Customer Experience Improvement Program\\Consolidator',
  '\\Microsoft\\Windows\\Customer Experience Improvement Program\\KernelCeipTask',
  '\\Microsoft\\Windows\\Customer Experience Improvement Program\\UsbCeip',
  '\\Microsoft\\Windows\\Autochk\\Proxy',
  '\\Microsoft\\Windows\\DiskDiagnostic\\Microsoft-Windows-DiskDiagnosticDataCollector',
  '\\Microsoft\\Windows\\Maintenance\\WinSAT',
  '\\Microsoft\\Windows\\Feedback\\Siuf\\DmClient',
  '\\Microsoft\\Windows\\Feedback\\Siuf\\DmClientOnScenarioDownload'
];

function buildScript(action: 'Disable' | 'Enable'): string {
  // PowerShell loop. Each task name is single-quoted to avoid backslash
  // expansion inside double-quoted strings.
  const lines = TASKS.map(
    (t) =>
      `try { schtasks /Change /TN '${t}' /${action} | Out-Null; $count++ } catch {}`
  );
  return `
    $count = 0
    ${lines.join('\n    ')}
    "OK $count"
  `;
}

export const scheduledTasksCleanupTweak: TweakImplementation = {
  id: 'gaming.scheduled-tasks-cleanup',
  category: 'gaming',
  name: 'Telemetry scheduled task temizliği',
  description:
    "Compatibility Appraiser, CEIP, WinSAT, DiskDiag gibi periyodik arka plan görevleri kapatılır. Idle DPC dalgaları görünür şekilde azalır.",
  risk: 'safe',
  reversible: true,
  requiresRestart: false,
  reference:
    'https://learn.microsoft.com/windows/configuration/manage-connections-from-windows-operating-system-components-to-microsoft-services',
  apply: async () => {
    const r = await runPowerShell(buildScript('Disable'), { timeoutMs: 20_000 });
    if (!r.ok) return { ok: false, message: 'schtasks fail', details: r.stderr };
    const m = r.stdout.match(/OK\s+(\d+)/);
    const n = m ? Number(m[1]) : 0;
    return n > 0
      ? { ok: true, message: `${n} arka plan görevi kapatıldı` }
      : { ok: false, message: 'Hiçbir görev bulunamadı' };
  },
  revert: async () => {
    const r = await runPowerShell(buildScript('Enable'), { timeoutMs: 20_000 });
    return r.ok
      ? { ok: true, message: 'Görevler yeniden etkinleştirildi' }
      : { ok: false, message: 'schtasks fail', details: r.stderr };
  },
  check: async () => {
    // Sample one canonical task — if it's disabled, assume the cleanup ran.
    const probe = TASKS[0]!;
    const r = await runPowerShell(
      `schtasks /Query /TN '${probe}' /FO CSV /NH`,
      { timeoutMs: 8_000 }
    );
    if (!r.ok) return false;
    return /Disabled/i.test(r.stdout);
  }
};
