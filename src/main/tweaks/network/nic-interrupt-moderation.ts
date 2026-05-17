import { runPowerShell } from '../../core/powershell';
import type { TweakImplementation } from '../types';
import { nicPropertyAvailability } from './nic-probe';

/**
 * Disable Interrupt Moderation on every active physical adapter.
 *
 * Interrupt Moderation batches ISR notifications to amortize CPU cost
 * across packet bursts — great for throughput, terrible for latency. With
 * it disabled, each incoming packet immediately raises an interrupt, so
 * the kernel queues it onto the receive thread without batching delay.
 * For tick-based games this typically removes ~1-2ms of jitter from the
 * inbound packet path.
 *
 * Adapters expose this via either the friendly "Interrupt Moderation"
 * display name OR the registry keyword "*InterruptModeration"; we try the
 * display name first and fall back to the keyword.
 */
const PS_APPLY = `
  $count = 0
  Get-NetAdapter | Where-Object Status -eq 'Up' | ForEach-Object {
    $a = $_
    $set = $false
    try {
      Set-NetAdapterAdvancedProperty -Name $a.Name -DisplayName 'Interrupt Moderation' -DisplayValue 'Disabled' -ErrorAction Stop
      $set = $true
    } catch {}
    if (-not $set) {
      try {
        Set-NetAdapterAdvancedProperty -Name $a.Name -RegistryKeyword '*InterruptModeration' -RegistryValue 0 -ErrorAction Stop
        $set = $true
      } catch {}
    }
    if ($set) { $count++ }
  }
  "OK $count"
`;

const PS_REVERT = `
  $count = 0
  Get-NetAdapter | Where-Object Status -eq 'Up' | ForEach-Object {
    $a = $_
    try {
      Set-NetAdapterAdvancedProperty -Name $a.Name -DisplayName 'Interrupt Moderation' -DisplayValue 'Enabled' -ErrorAction Stop
      $count++
    } catch {
      try {
        Set-NetAdapterAdvancedProperty -Name $a.Name -RegistryKeyword '*InterruptModeration' -RegistryValue 1 -ErrorAction Stop
        $count++
      } catch {}
    }
  }
  "OK $count"
`;

const PS_CHECK = `
  $any = $false
  Get-NetAdapter | Where-Object Status -eq 'Up' | ForEach-Object {
    $p = Get-NetAdapterAdvancedProperty -Name $_.Name -RegistryKeyword '*InterruptModeration' -ErrorAction SilentlyContinue
    if ($p -and $p.RegistryValue -eq 0) { $any = $true }
  }
  if ($any) { 'YES' } else { 'NO' }
`;

export const nicInterruptModerationTweak: TweakImplementation = {
  id: 'network.nic-interrupt-moderation',
  category: 'network',
  name: 'Interrupt Moderation kapat (NIC)',
  description:
    "Aktif tüm fiziksel adaptörlerde Interrupt Moderation kapatılır. Gelen paket başına anında ISR — ~1-2ms input jitter'ı düşer.",
  risk: 'moderate',
  reversible: true,
  requiresRestart: false,
  reference:
    'https://learn.microsoft.com/windows-server/networking/technologies/network-subsystem/net-sub-performance-tuning-nics',
  apply: async () => {
    const r = await runPowerShell(PS_APPLY, { timeoutMs: 15_000 });
    if (!r.ok) return { ok: false, message: 'Set-NetAdapter fail', details: r.stderr };
    const m = r.stdout.match(/OK\s+(\d+)/);
    const n = m ? Number(m[1]) : 0;
    return n > 0
      ? { ok: true, message: `${n} adaptörde IM kapatıldı` }
      : { ok: false, message: 'Hiçbir adaptör desteklemiyor' };
  },
  revert: async () => {
    const r = await runPowerShell(PS_REVERT, { timeoutMs: 15_000 });
    return r.ok
      ? { ok: true, message: 'IM yeniden açıldı' }
      : { ok: false, message: 'Geri alınamadı', details: r.stderr };
  },
  check: async () => {
    const r = await runPowerShell(PS_CHECK, { timeoutMs: 8_000 });
    return r.ok && /YES/.test(r.stdout);
  },
  isAvailable: () =>
    nicPropertyAvailability(
      { displayName: 'Interrupt Moderation', keyword: '*InterruptModeration' },
      'Aktif NIC sürücüleri Interrupt Moderation property\'sini açmıyor.'
    )
};
