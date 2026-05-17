import { runPowerShell } from '../../core/powershell';
import { backupJson } from '../../core/backup';
import type { TweakImplementation } from '../types';

const NVIDIA_SERVICES = [
  'NvTelemetryContainer',
  'NvContainerLocalSystem',
  'NvContainerNetworkService'
];

interface ServiceSnapshot {
  name: string;
  startType: string;
  status: string;
}

async function readServices(): Promise<ServiceSnapshot[] | null> {
  const list = NVIDIA_SERVICES.map((s) => `'${s}'`).join(',');
  const ps = `
    Get-Service -Name @(${list}) -ErrorAction SilentlyContinue |
      ForEach-Object {
        [PSCustomObject]@{
          Name = $_.Name
          StartType = [string]$_.StartType
          Status = [string]$_.Status
        }
      } | ConvertTo-Json -Compress
  `;
  const r = await runPowerShell(ps, { timeoutMs: 10_000 });
  if (!r.ok) return null;
  try {
    const parsed = JSON.parse(r.stdout || '[]');
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    return null;
  }
}

// Reference: https://nvidia.custhelp.com/app/answers/detail/a_id/4789
export const nvidiaTelemetryTweak: TweakImplementation = {
  id: 'privacy.disable-nvidia-telemetry',
  category: 'privacy',
  name: 'NVIDIA telemetri servislerini kapat',
  description:
    'NvTelemetryContainer ve ilgili NVIDIA Container servislerini Disabled yapar. Sürücü güncellemeleri etkilenmez, sadece telemetri verisi gönderimi engellenir.',
  risk: 'safe',
  reversible: true,
  requiresRestart: false,
  reference: 'https://nvidia.custhelp.com/app/answers/detail/a_id/4789',

  isAvailable: async () => {
    const list = await readServices();
    if (!list || list.length === 0) {
      return { available: false, reason: 'NVIDIA servisi bulunamadı' };
    }
    return { available: true };
  },

  apply: async () => {
    const before = await readServices();
    if (before) backupJson('privacy.nvidia-telemetry', before);
    const list = NVIDIA_SERVICES.map((s) => `'${s}'`).join(',');
    const ps = `
      foreach ($n in @(${list})) {
        $svc = Get-Service -Name $n -ErrorAction SilentlyContinue
        if ($svc) {
          Stop-Service -Name $n -Force -ErrorAction SilentlyContinue
          Set-Service -Name $n -StartupType Disabled
        }
      }
      'OK'
    `;
    const r = await runPowerShell(ps, { timeoutMs: 30_000 });
    return r.ok && r.stdout.includes('OK')
      ? { ok: true, message: `${NVIDIA_SERVICES.length} NVIDIA servisi devre dışı bırakıldı` }
      : { ok: false, message: r.stderr || r.stdout };
  },

  revert: async () => {
    const list = NVIDIA_SERVICES.map((s) => `'${s}'`).join(',');
    const ps = `
      foreach ($n in @(${list})) {
        $svc = Get-Service -Name $n -ErrorAction SilentlyContinue
        if ($svc) {
          Set-Service -Name $n -StartupType Manual
        }
      }
      'OK'
    `;
    const r = await runPowerShell(ps, { timeoutMs: 15_000 });
    return r.ok ? { ok: true, message: 'Manual\'a alındı (varsayılan)' } : { ok: false, message: r.stderr };
  },

  check: async () => {
    const list = await readServices();
    if (!list || list.length === 0) return false;
    return list.every((s) => s.startType === 'Disabled');
  }
};
