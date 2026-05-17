import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { StartupItem, TweakResult } from '@shared/types';
import { runPowerShell, runReg } from '../core/powershell';
import { backupJson } from '../core/backup';

interface PsRunEntry {
  Hive: string;
  Name: string;
  Value: string;
  Disabled?: boolean;
}

const RUN_DUMP = `
  $items = @()
  foreach ($hive in @('HKCU','HKLM')) {
    $path = "${'$'}{hive}:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run"
    if (Test-Path $path) {
      $key = Get-Item $path
      foreach ($n in $key.GetValueNames()) {
        $items += [PSCustomObject]@{
          Hive = $hive
          Name = $n
          Value = (Get-ItemProperty -Path $path -Name $n -ErrorAction SilentlyContinue).$n
          Disabled = $false
        }
      }
    }
  }
  # ApprovedRun: bytes start with 02/03 = enabled, 04/05/06 = disabled
  foreach ($hive in @('HKCU','HKLM')) {
    $apath = "${'$'}{hive}:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run"
    if (Test-Path $apath) {
      $akey = Get-Item $apath
      foreach ($n in $akey.GetValueNames()) {
        $bytes = (Get-ItemProperty -Path $apath -Name $n).$n
        $first = if ($bytes -is [byte[]]) { $bytes[0] } else { 0 }
        $disabled = ($first -in 3,4,5,6)
        $existing = $items | Where-Object { $_.Hive -eq $hive -and $_.Name -eq $n }
        if ($existing) { $existing.Disabled = $disabled }
      }
    }
  }
  $items | ConvertTo-Json -Compress -Depth 5
`;

async function listRunEntries(): Promise<StartupItem[]> {
  const r = await runPowerShell(RUN_DUMP, { timeoutMs: 15_000 });
  if (!r.ok) return [];
  let parsed: PsRunEntry | PsRunEntry[] = [];
  try {
    parsed = JSON.parse(r.stdout || '[]');
  } catch {
    return [];
  }
  const arr = Array.isArray(parsed) ? parsed : [parsed];
  return arr.map((e) => ({
    scope: e.Hive === 'HKCU' ? 'HKCU\\Run' : 'HKLM\\Run',
    name: e.Name,
    command: e.Value ?? '',
    enabled: !e.Disabled,
    identifier: `${e.Hive}|${e.Name}`
  }));
}

async function listScheduledStartup(): Promise<StartupItem[]> {
  const ps = `
    $tasks = Get-ScheduledTask -ErrorAction SilentlyContinue | Where-Object {
      $_.Triggers | Where-Object { $_.CimClass.CimClassName -eq 'MSFT_TaskLogonTrigger' -or $_.CimClass.CimClassName -eq 'MSFT_TaskBootTrigger' }
    } | Where-Object { $_.State -ne 'Disabled' -or $_.State -eq 'Disabled' }
    $tasks | ForEach-Object {
      [PSCustomObject]@{
        Path = $_.TaskPath
        Name = $_.TaskName
        State = [string]$_.State
        Action = ($_.Actions | ForEach-Object { $_.Execute }) -join '; '
      }
    } | ConvertTo-Json -Compress
  `;
  const r = await runPowerShell(ps, { timeoutMs: 30_000 });
  if (!r.ok) return [];
  let parsed: { Path: string; Name: string; State: string; Action: string }[] = [];
  try {
    const raw = JSON.parse(r.stdout || '[]');
    parsed = Array.isArray(raw) ? raw : [raw];
  } catch {
    return [];
  }
  return parsed.map((t) => ({
    scope: 'TaskScheduler' as const,
    name: t.Name,
    command: t.Action || '(zamanlanmış görev)',
    enabled: t.State !== 'Disabled',
    identifier: `${t.Path}${t.Name}`
  }));
}

async function setEnabled(item: StartupItem, enabled: boolean): Promise<TweakResult> {
  if (item.scope === 'HKCU\\Run' || item.scope === 'HKLM\\Run') {
    const hive = item.scope === 'HKCU\\Run' ? 'HKCU' : 'HKLM';
    const path = `${hive}\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run`;
    backupJson(`startup.${item.identifier}`, item);
    const flag = enabled ? '02000000000000000000000000000000' : '03000000000000000000000000000000';
    const r = await runReg(['ADD', path, '/v', item.name, '/t', 'REG_BINARY', '/d', flag, '/f']);
    return r.ok
      ? { ok: true, message: `${item.name}: ${enabled ? 'açık' : 'kapalı'}` }
      : { ok: false, message: r.stderr };
  }
  if (item.scope === 'TaskScheduler') {
    const action = enabled ? 'Enable-ScheduledTask' : 'Disable-ScheduledTask';
    const r = await runPowerShell(
      `${action} -TaskName '${item.name.replace(/'/g, "''")}' -ErrorAction Stop; 'OK'`,
      { timeoutMs: 15_000 }
    );
    return r.ok ? { ok: true, message: `${item.name}: ${enabled ? 'açık' : 'kapalı'}` } : { ok: false, message: r.stderr };
  }
  return { ok: false, message: 'Desteklenmeyen kapsam' };
}

export function registerStartupHandlers(): void {
  ipcMain.handle(IPC.Startup.List, async () => {
    const [run, sched] = await Promise.all([listRunEntries(), listScheduledStartup()]);
    return [...run, ...sched];
  });
  ipcMain.handle(IPC.Startup.SetEnabled, (_e, item: StartupItem, enabled: boolean) =>
    setEnabled(item, enabled)
  );
}
