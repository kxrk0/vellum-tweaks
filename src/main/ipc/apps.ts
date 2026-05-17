import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { AppPackage, TweakResult } from '@shared/types';
import { runPowerShell } from '../core/powershell';
import { logger } from '../core/logger';

const KNOWN_BLOAT = new Set([
  'Microsoft.GetHelp',
  'Microsoft.Getstarted',
  'Microsoft.MicrosoftSolitaireCollection',
  'Microsoft.SkypeApp',
  'Microsoft.WindowsAlarms',
  'Microsoft.WindowsCamera',
  'Microsoft.WindowsFeedbackHub',
  'Microsoft.WindowsMaps',
  'Microsoft.WindowsSoundRecorder',
  'Microsoft.YourPhone',
  'Microsoft.ZuneMusic',
  'Microsoft.ZuneVideo',
  'Microsoft.XboxGamingOverlay',
  'Microsoft.XboxGameOverlay',
  'Microsoft.XboxApp',
  'Microsoft.XboxIdentityProvider',
  'Microsoft.XboxSpeechToTextOverlay',
  'Microsoft.MixedReality.Portal',
  'Microsoft.Office.OneNote',
  'Microsoft.People',
  'Microsoft.BingNews',
  'Microsoft.BingWeather',
  'Microsoft.MicrosoftStickyNotes',
  'MicrosoftTeams',
  'Clipchamp.Clipchamp'
]);

interface PsAppx {
  Name: string;
  PackageFullName: string;
  Publisher: string;
  IsFramework: boolean;
}

async function listApps(): Promise<AppPackage[]> {
  const ps = `
    Get-AppxPackage -AllUsers -ErrorAction SilentlyContinue |
      Where-Object { -not $_.IsFramework -and -not $_.NonRemovable } |
      Select-Object Name, PackageFullName, Publisher, IsFramework |
      ConvertTo-Json -Compress
  `;
  const r = await runPowerShell(ps, { timeoutMs: 30_000 });
  if (!r.ok) {
    logger.warn('listApps failed:', r.stderr);
    return [];
  }
  let parsed: PsAppx | PsAppx[] = [];
  try {
    parsed = JSON.parse(r.stdout || '[]');
  } catch (e) {
    logger.warn('listApps parse failed:', e);
    return [];
  }
  const arr = Array.isArray(parsed) ? parsed : [parsed];
  return arr
    .filter((p) => p.Name)
    .map((p) => ({
      name: p.Name,
      displayName: p.Name.replace(/^Microsoft\./, ''),
      publisher: (p.Publisher ?? '').replace(/CN=/, ''),
      isSystemApp: !KNOWN_BLOAT.has(p.Name),
      isBloat: KNOWN_BLOAT.has(p.Name)
    }))
    .sort((a, b) => {
      // bloat first, then by name
      if (a.isBloat !== b.isBloat) return a.isBloat ? -1 : 1;
      return a.displayName.localeCompare(b.displayName, 'tr');
    });
}

async function removeApp(name: string): Promise<TweakResult> {
  const safe = name.replace(/[^A-Za-z0-9._-]/g, '');
  if (!safe || safe !== name) {
    return { ok: false, message: 'Geçersiz paket adı' };
  }
  const ps = `
    Get-AppxPackage -Name '${safe}' -AllUsers -ErrorAction SilentlyContinue |
      ForEach-Object { Remove-AppxPackage -Package $_.PackageFullName -AllUsers -ErrorAction Stop }
    'OK'
  `;
  const r = await runPowerShell(ps, { timeoutMs: 60_000 });
  return r.ok && r.stdout.includes('OK')
    ? { ok: true, message: `${name} kaldırıldı` }
    : { ok: false, message: r.stderr || r.stdout };
}

export function registerAppHandlers(): void {
  ipcMain.handle(IPC.Apps.List, () => listApps());
  ipcMain.handle(IPC.Apps.Remove, (_e, name: string) => removeApp(name));
}
