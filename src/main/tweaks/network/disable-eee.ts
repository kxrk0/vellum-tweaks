import { runPowerShell } from '../../core/powershell';
import type { TweakImplementation } from '../types';
import { nicPropertyAvailability } from './nic-probe';

/**
 * Disable IEEE 802.3az Energy Efficient Ethernet. EEE saves a couple of
 * watts by parking the PHY in Low Power Idle when the link is quiet, then
 * waking it back up on outbound traffic. The wake-up takes ~16μs which is
 * usually fine, but in twitch-game scenarios it adds noise to the
 * inter-packet timing budget.
 *
 * Wi-Fi adapters don't expose the property; we silently skip them.
 */
const PS_APPLY = `
  $count = 0
  Get-NetAdapter | Where-Object Status -eq 'Up' | ForEach-Object {
    $a = $_
    foreach ($spec in @(@{Display='Energy Efficient Ethernet'; Kw='*EEE'},
                        @{Display='Energy-Efficient Ethernet'; Kw='*EEE'})) {
      try {
        Set-NetAdapterAdvancedProperty -Name $a.Name -DisplayName $spec.Display -DisplayValue 'Disabled' -ErrorAction Stop
        $count++
        break
      } catch {}
    }
  }
  "OK $count"
`;

const PS_REVERT = `
  Get-NetAdapter | Where-Object Status -eq 'Up' | ForEach-Object {
    foreach ($name in 'Energy Efficient Ethernet', 'Energy-Efficient Ethernet') {
      try {
        Set-NetAdapterAdvancedProperty -Name $_.Name -DisplayName $name -DisplayValue 'Enabled' -ErrorAction Stop
        break
      } catch {}
    }
  }
  'OK'
`;

const PS_CHECK = `
  $any = $false
  Get-NetAdapter | Where-Object Status -eq 'Up' | ForEach-Object {
    foreach ($name in 'Energy Efficient Ethernet', 'Energy-Efficient Ethernet') {
      $p = Get-NetAdapterAdvancedProperty -Name $_.Name -DisplayName $name -ErrorAction SilentlyContinue
      if ($p -and $p.DisplayValue -eq 'Disabled') { $any = $true; break }
    }
  }
  if ($any) { 'YES' } else { 'NO' }
`;

export const disableEeeTweak: TweakImplementation = {
  id: 'network.disable-eee',
  category: 'network',
  name: 'Energy Efficient Ethernet kapat',
  description:
    "PHY'nin idle anında Low Power moduna geçişi kapatılır. Wake-up gecikmesinden inter-packet jitter'ı ~16μs azalır.",
  risk: 'safe',
  reversible: true,
  requiresRestart: false,
  apply: async () => {
    const r = await runPowerShell(PS_APPLY, { timeoutMs: 15_000 });
    if (!r.ok) return { ok: false, message: 'Set-NetAdapter fail', details: r.stderr };
    const m = r.stdout.match(/OK\s+(\d+)/);
    const n = m ? Number(m[1]) : 0;
    return n > 0
      ? { ok: true, message: `${n} adaptörde EEE kapatıldı` }
      : { ok: false, message: 'Adaptör EEE özelliğini açmıyor' };
  },
  revert: async () => {
    const r = await runPowerShell(PS_REVERT, { timeoutMs: 15_000 });
    return r.ok
      ? { ok: true, message: 'EEE yeniden açıldı' }
      : { ok: false, message: 'Geri alınamadı', details: r.stderr };
  },
  check: async () => {
    const r = await runPowerShell(PS_CHECK, { timeoutMs: 8_000 });
    return r.ok && /YES/.test(r.stdout);
  },
  isAvailable: () =>
    nicPropertyAvailability(
      { displayName: ['Energy Efficient Ethernet', 'Energy-Efficient Ethernet'] },
      'Aktif NIC sürücüleri EEE advanced property\'sini açmıyor (Wi-Fi adaptörleri normalde desteklemez).'
    )
};
