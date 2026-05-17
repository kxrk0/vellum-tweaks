import { runPowerShell } from '../../core/powershell';
import type { TweakImplementation } from '../types';
import { nicPropertyAvailability } from './nic-probe';

/**
 * Disable 802.3x Flow Control. Flow Control lets a downstream device send
 * PAUSE frames upstream when its receive buffer fills, which is great for
 * lossless storage networks and absolutely awful for latency-sensitive
 * gaming traffic — a single PAUSE frame can stall the line for tens of ms.
 *
 * Modern home networks don't see PAUSE frames at all (consumer switches
 * ignore them), but the toggle still costs nothing and gets cited
 * everywhere as a "safe latency win".
 */
const PS_APPLY = `
  $count = 0
  Get-NetAdapter | Where-Object Status -eq 'Up' | ForEach-Object {
    $a = $_
    try {
      Set-NetAdapterAdvancedProperty -Name $a.Name -DisplayName 'Flow Control' -DisplayValue 'Disabled' -ErrorAction Stop
      $count++
    } catch {
      try {
        Set-NetAdapterAdvancedProperty -Name $a.Name -RegistryKeyword '*FlowControl' -RegistryValue 0 -ErrorAction Stop
        $count++
      } catch {}
    }
  }
  "OK $count"
`;

const PS_REVERT = `
  Get-NetAdapter | Where-Object Status -eq 'Up' | ForEach-Object {
    try {
      Set-NetAdapterAdvancedProperty -Name $_.Name -DisplayName 'Flow Control' -DisplayValue 'Rx & Tx Enabled' -ErrorAction Stop
    } catch {
      try {
        Set-NetAdapterAdvancedProperty -Name $_.Name -RegistryKeyword '*FlowControl' -RegistryValue 3 -ErrorAction SilentlyContinue
      } catch {}
    }
  }
  'OK'
`;

const PS_CHECK = `
  $any = $false
  Get-NetAdapter | Where-Object Status -eq 'Up' | ForEach-Object {
    $p = Get-NetAdapterAdvancedProperty -Name $_.Name -RegistryKeyword '*FlowControl' -ErrorAction SilentlyContinue
    if ($p -and $p.RegistryValue -eq 0) { $any = $true }
  }
  if ($any) { 'YES' } else { 'NO' }
`;

export const nicFlowControlTweak: TweakImplementation = {
  id: 'network.nic-flow-control',
  category: 'network',
  name: 'Flow Control kapat (NIC)',
  description:
    "802.3x PAUSE frame'leri kapatılır. Yoğun trafikte downstream stall riskini ortadan kaldırır.",
  risk: 'safe',
  reversible: true,
  requiresRestart: false,
  apply: async () => {
    const r = await runPowerShell(PS_APPLY, { timeoutMs: 15_000 });
    if (!r.ok) return { ok: false, message: 'Set-NetAdapter fail', details: r.stderr };
    const m = r.stdout.match(/OK\s+(\d+)/);
    const n = m ? Number(m[1]) : 0;
    return n > 0
      ? { ok: true, message: `${n} adaptörde Flow Control kapatıldı` }
      : { ok: false, message: 'Hiçbir adaptör desteklemiyor' };
  },
  revert: async () => {
    const r = await runPowerShell(PS_REVERT, { timeoutMs: 15_000 });
    return r.ok
      ? { ok: true, message: 'Flow Control yeniden açıldı' }
      : { ok: false, message: 'Geri alınamadı', details: r.stderr };
  },
  check: async () => {
    const r = await runPowerShell(PS_CHECK, { timeoutMs: 8_000 });
    return r.ok && /YES/.test(r.stdout);
  },
  isAvailable: () =>
    nicPropertyAvailability(
      { displayName: 'Flow Control', keyword: '*FlowControl' },
      'Aktif NIC sürücüleri Flow Control advanced property\'sini açmıyor.'
    )
};
