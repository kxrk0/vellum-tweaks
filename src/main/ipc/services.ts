import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { ServiceInfo, ServiceStartType, ServiceStatus, TweakResult } from '@shared/types';
import { runPowerShell } from '../core/powershell';
import { backupJson } from '../core/backup';
import { logger } from '../core/logger';

interface ManagedService {
  name: string;
  recommendedStartType: ServiceStartType;
  note?: string;
  description: string;
}

const MANAGED: ManagedService[] = [
  { name: 'DiagTrack', recommendedStartType: 'Disabled', description: 'Bağlı kullanıcı deneyimleri ve telemetri' },
  { name: 'dmwappushservice', recommendedStartType: 'Disabled', description: 'WAP Push mesajlaşma yönlendirme' },
  { name: 'WSearch', recommendedStartType: 'Manual', note: 'HDD kullanıyorsanız Manual yerine Auto kalsın.', description: 'Windows Search indeksleyicisi' },
  { name: 'XblGameSave', recommendedStartType: 'Disabled', description: 'Xbox Live oyun kaydetme' },
  { name: 'XboxNetApiSvc', recommendedStartType: 'Disabled', description: 'Xbox Live ağ servisi' },
  { name: 'XboxGipSvc', recommendedStartType: 'Manual', description: 'Xbox Game Input Protocol' },
  { name: 'MapsBroker', recommendedStartType: 'Disabled', description: 'Çevrimdışı haritaları indirici' },
  { name: 'RetailDemo', recommendedStartType: 'Disabled', description: 'Mağaza demo modu' },
  { name: 'Fax', recommendedStartType: 'Disabled', description: 'Faks gönderme/alma' },
  { name: 'WMPNetworkSvc', recommendedStartType: 'Disabled', description: 'Windows Media Player ağ paylaşımı' }
];

interface PsService {
  Name: string;
  DisplayName: string;
  Status: number; // PS Status enum value
  StartType: number; // PS StartupType enum value
}

const STATUS_MAP: Record<number, ServiceStatus> = {
  1: 'Stopped',
  4: 'Running',
  7: 'Paused'
};

const START_MAP: Record<number, ServiceStartType> = {
  0: 'Manual', // Boot — collapse
  1: 'Manual', // System — collapse
  2: 'Automatic',
  3: 'Manual',
  4: 'Disabled'
};

async function listServices(): Promise<ServiceInfo[]> {
  const names = MANAGED.map((m) => `'${m.name}'`).join(',');
  const ps = `
    $services = Get-Service -Name @(${names}) -ErrorAction SilentlyContinue
    $services | ForEach-Object {
      [PSCustomObject]@{
        Name = $_.Name
        DisplayName = $_.DisplayName
        Status = [int]$_.Status
        StartType = [int]$_.StartType
      }
    } | ConvertTo-Json -Compress
  `;
  const r = await runPowerShell(ps, { timeoutMs: 15_000 });
  if (!r.ok) return [];
  let parsed: PsService | PsService[] = [];
  try {
    parsed = JSON.parse(r.stdout || '[]');
  } catch (e) {
    logger.warn('services list parse failed', e);
    return [];
  }
  const arr = Array.isArray(parsed) ? parsed : [parsed];
  const byName = new Map(arr.map((s) => [s.Name, s]));

  return MANAGED.map((m) => {
    const svc = byName.get(m.name);
    if (!svc) {
      return {
        name: m.name,
        displayName: m.name,
        status: 'Unknown' as const,
        startType: 'Manual' as const,
        note: 'Bu sürümde mevcut değil'
      };
    }
    return {
      name: svc.Name,
      displayName: svc.DisplayName || svc.Name,
      status: STATUS_MAP[svc.Status] ?? 'Unknown',
      startType: START_MAP[svc.StartType] ?? 'Manual',
      note: m.note
    };
  });
}

async function setStartType(name: string, type: ServiceStartType): Promise<TweakResult> {
  // Snapshot before change
  const snap = await runPowerShell(
    `Get-Service -Name '${name}' | Select-Object -Property Name,Status,StartType | ConvertTo-Json -Compress`,
    { timeoutMs: 10_000 }
  );
  if (snap.ok) backupJson(`service.${name}`, JSON.parse(snap.stdout || '{}'));

  let cmd = `Set-Service -Name '${name}' -StartupType ${type}`;
  if (type === 'Disabled') {
    cmd = `Stop-Service -Name '${name}' -Force -ErrorAction SilentlyContinue; ${cmd}`;
  } else if (type === 'Automatic' || type === 'AutomaticDelayedStart') {
    cmd = `${cmd}; Start-Service -Name '${name}' -ErrorAction SilentlyContinue`;
  }
  const r = await runPowerShell(cmd, { timeoutMs: 20_000 });
  return r.ok
    ? { ok: true, message: `${name} → ${type}` }
    : { ok: false, message: r.stderr || r.stdout };
}

async function applyRecommended(): Promise<TweakResult> {
  let ok = 0;
  for (const m of MANAGED) {
    const r = await setStartType(m.name, m.recommendedStartType);
    if (r.ok) ok += 1;
  }
  return { ok: true, message: `${ok}/${MANAGED.length} servis önerilen ayara çekildi` };
}

export function registerServiceHandlers(): void {
  ipcMain.handle(IPC.Services.List, () => listServices());
  ipcMain.handle(IPC.Services.SetStartType, (_e, name: string, type: ServiceStartType) =>
    setStartType(name, type)
  );
  ipcMain.handle(IPC.Services.ApplyRecommended, () => applyRecommended());
}
