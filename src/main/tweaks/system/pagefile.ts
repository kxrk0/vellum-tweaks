import { runPowerShell } from '../../core/powershell';
import { backupJson } from '../../core/backup';
import type { TweakImplementation } from '../types';

interface PagefileSnapshot {
  automaticManaged: boolean;
  initialMb: number;
  maximumMb: number;
  name: string;
}

async function readPagefile(): Promise<PagefileSnapshot | null> {
  const ps = `
    $cs = Get-CimInstance Win32_ComputerSystem
    $pf = Get-CimInstance Win32_PageFileSetting -ErrorAction SilentlyContinue | Select-Object -First 1
    [PSCustomObject]@{
      AutomaticManaged = [bool]$cs.AutomaticManagedPagefile
      InitialMb = if ($pf) { [int]$pf.InitialSize } else { 0 }
      MaximumMb = if ($pf) { [int]$pf.MaximumSize } else { 0 }
      Name = if ($pf) { [string]$pf.Name } else { 'C:\\pagefile.sys' }
    } | ConvertTo-Json -Compress
  `;
  const r = await runPowerShell(ps, { timeoutMs: 15_000 });
  if (!r.ok) return null;
  try {
    const parsed = JSON.parse(r.stdout) as {
      AutomaticManaged: boolean;
      InitialMb: number;
      MaximumMb: number;
      Name: string;
    };
    return {
      automaticManaged: parsed.AutomaticManaged,
      initialMb: parsed.InitialMb,
      maximumMb: parsed.MaximumMb,
      name: parsed.Name
    };
  } catch {
    return null;
  }
}

// Fixed size = 1.5x RAM (rounded), capped 16-32 GB. Common gaming guidance.
async function recommendedFixedSizeMb(): Promise<number> {
  const r = await runPowerShell(
    "(Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory",
    { timeoutMs: 5_000 }
  );
  if (!r.ok) return 8192;
  const bytes = Number(r.stdout.trim()) || 0;
  const ramMb = Math.round(bytes / (1024 * 1024));
  const target = Math.round(ramMb * 1.5);
  // clamp 4 GB minimum, 32 GB max
  return Math.min(32 * 1024, Math.max(4 * 1024, target));
}

async function applyFixed(): Promise<{ ok: boolean; message?: string; details?: string }> {
  const before = await readPagefile();
  if (before) backupJson('system.pagefile-fixed', before);
  const sizeMb = await recommendedFixedSizeMb();
  const ps = `
    $cs = Get-CimInstance Win32_ComputerSystem
    if ($cs.AutomaticManagedPagefile) {
      $cs | Set-CimInstance -Property @{ AutomaticManagedPagefile = $false }
    }
    $pf = Get-CimInstance Win32_PageFileSetting -Filter "Name='C:\\\\pagefile.sys'" -ErrorAction SilentlyContinue
    if (-not $pf) {
      $pf = New-CimInstance -ClassName Win32_PageFileSetting -Property @{ Name = 'C:\\pagefile.sys' }
    }
    Set-CimInstance -InputObject $pf -Property @{ InitialSize = ${sizeMb}; MaximumSize = ${sizeMb} }
    'OK'
  `;
  const r = await runPowerShell(ps, { timeoutMs: 30_000 });
  return r.ok && r.stdout.includes('OK')
    ? { ok: true, message: `Sabit ${Math.round(sizeMb / 1024)} GB ayarlandı (yeniden başlatma gerekir)` }
    : { ok: false, details: r.stderr || r.stdout };
}

async function applySystemManaged(): Promise<{ ok: boolean; message?: string; details?: string }> {
  const before = await readPagefile();
  if (before) backupJson('system.pagefile-system-managed', before);
  const ps = `
    $cs = Get-CimInstance Win32_ComputerSystem
    if (-not $cs.AutomaticManagedPagefile) {
      $cs | Set-CimInstance -Property @{ AutomaticManagedPagefile = $true }
    }
    'OK'
  `;
  const r = await runPowerShell(ps, { timeoutMs: 15_000 });
  return r.ok && r.stdout.includes('OK')
    ? { ok: true, message: 'Sayfa dosyası: sistem yönetimine devredildi' }
    : { ok: false, details: r.stderr || r.stdout };
}

// "Apply" sets a sane fixed size; "Revert" returns control to Windows.
export const pagefileFixedTweak: TweakImplementation = {
  id: 'system.pagefile-fixed',
  category: 'system',
  name: 'Sabit boyutlu sayfa dosyası (ileri)',
  description:
    'Pagefile büyüklüğünü RAM\'in ~1.5 katına kilitler (4-32 GB sınırlı). Yoğun yazma yapan uygulamalarda fragmantasyon ve I/O dalgalanması azalır.',
  risk: 'advanced',
  reversible: true,
  requiresRestart: true,
  reference: 'https://learn.microsoft.com/troubleshoot/windows-client/performance/how-to-determine-the-appropriate-page-file-size-for-64-bit-versions-of-windows',
  apply: applyFixed,
  revert: applySystemManaged,
  check: async () => {
    const cur = await readPagefile();
    return cur !== null && cur.automaticManaged === false && cur.initialMb > 0;
  }
};
