import { runPowerShell } from '../../core/powershell';
import type { TweakImplementation } from '../types';
import { nicPropertyAvailability } from './nic-probe';

/**
 * Disable Large Send Offload v2 (IPv4 + IPv6) on every active adapter. LSO
 * lets the NIC chunk a 64KB TCP send into MTU-sized segments in hardware,
 * which is great for raw throughput on storage workloads but introduces
 * batching at exactly the wrong layer for game packets — the adapter
 * holds the buffer until it has enough to fill a chunk.
 *
 * Disabling LSO pushes segmentation back to the kernel, which immediately
 * pushes each game packet onto the wire.
 */
const PS_APPLY = `
  $count = 0
  Get-NetAdapter | Where-Object Status -eq 'Up' | ForEach-Object {
    $a = $_
    foreach ($kw in '*LsoV2IPv4', '*LsoV2IPv6') {
      try {
        Set-NetAdapterAdvancedProperty -Name $a.Name -RegistryKeyword $kw -RegistryValue 0 -ErrorAction Stop
        $count++
      } catch {}
    }
  }
  "OK $count"
`;

const PS_REVERT = `
  Get-NetAdapter | Where-Object Status -eq 'Up' | ForEach-Object {
    foreach ($kw in '*LsoV2IPv4', '*LsoV2IPv6') {
      try {
        Set-NetAdapterAdvancedProperty -Name $_.Name -RegistryKeyword $kw -RegistryValue 1 -ErrorAction SilentlyContinue
      } catch {}
    }
  }
  'OK'
`;

const PS_CHECK = `
  $any = $false
  Get-NetAdapter | Where-Object Status -eq 'Up' | ForEach-Object {
    foreach ($kw in '*LsoV2IPv4', '*LsoV2IPv6') {
      $p = Get-NetAdapterAdvancedProperty -Name $_.Name -RegistryKeyword $kw -ErrorAction SilentlyContinue
      if ($p -and $p.RegistryValue -eq 0) { $any = $true }
    }
  }
  if ($any) { 'YES' } else { 'NO' }
`;

export const disableLsoTweak: TweakImplementation = {
  id: 'network.disable-lso',
  category: 'network',
  name: 'Large Send Offload kapat (LSOv2)',
  description:
    'LSOv2 IPv4 + IPv6 NIC seviyesinde kapatılır. Oyun paketleri kuyrukta beklemeden anında wire\'a gider.',
  risk: 'moderate',
  reversible: true,
  requiresRestart: false,
  apply: async () => {
    const r = await runPowerShell(PS_APPLY, { timeoutMs: 15_000 });
    if (!r.ok) return { ok: false, message: 'Set-NetAdapter fail', details: r.stderr };
    const m = r.stdout.match(/OK\s+(\d+)/);
    const n = m ? Number(m[1]) : 0;
    return n > 0
      ? { ok: true, message: `${n} LSO offload kapatıldı` }
      : { ok: false, message: 'Hiçbir adaptör desteklemiyor' };
  },
  revert: async () => {
    const r = await runPowerShell(PS_REVERT, { timeoutMs: 15_000 });
    return r.ok
      ? { ok: true, message: 'LSO yeniden açıldı' }
      : { ok: false, message: 'Geri alınamadı', details: r.stderr };
  },
  check: async () => {
    const r = await runPowerShell(PS_CHECK, { timeoutMs: 8_000 });
    return r.ok && /YES/.test(r.stdout);
  },
  isAvailable: () =>
    nicPropertyAvailability(
      { keyword: ['*LsoV2IPv4', '*LsoV2IPv6'] },
      'Aktif NIC sürücüleri LSOv2 advanced property\'sini açmıyor.'
    )
};
