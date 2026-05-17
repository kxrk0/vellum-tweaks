import { runPowerShell } from '../../core/powershell';
import type { TweakImplementation } from '../types';
import { anyNetbtInterfaceExists } from './nic-probe';

/**
 * Disable NetBIOS over TCP/IP on every active interface.
 *
 * NetBIOS over TCP is the legacy Windows name resolution protocol. Modern
 * networks use DNS + LLMNR + mDNS; NetBIOS is decades-deprecated and only
 * exists for backwards compatibility with pre-Win2k file shares. Each
 * interface keeps a NetBT broadcast loop alive (UDP 137/138) and burns a
 * small amount of CPU + bandwidth on broadcast handling for traffic
 * almost nothing in 2026 actually uses.
 *
 * Per-NIC config lives under `Tcpip_<GUID>` keys; we have to enumerate.
 * NetbiosOptions = 2 means "disable", which is the recommended setting
 * for any network where you don't depend on legacy NetBIOS shares.
 */
const PS_APPLY = `
  $base = 'HKLM:\\SYSTEM\\CurrentControlSet\\Services\\NetBT\\Parameters\\Interfaces'
  $count = 0
  Get-ChildItem $base -ErrorAction SilentlyContinue | Where-Object { $_.PSChildName -like 'Tcpip_*' } | ForEach-Object {
    try {
      Set-ItemProperty -Path $_.PSPath -Name 'NetbiosOptions' -Type DWord -Value 2 -ErrorAction Stop
      $count++
    } catch {}
  }
  "OK $count"
`;

const PS_REVERT = `
  $base = 'HKLM:\\SYSTEM\\CurrentControlSet\\Services\\NetBT\\Parameters\\Interfaces'
  Get-ChildItem $base -ErrorAction SilentlyContinue | Where-Object { $_.PSChildName -like 'Tcpip_*' } | ForEach-Object {
    try { Set-ItemProperty -Path $_.PSPath -Name 'NetbiosOptions' -Type DWord -Value 0 -ErrorAction Stop } catch {}
  }
  'OK'
`;

const PS_CHECK = `
  $base = 'HKLM:\\SYSTEM\\CurrentControlSet\\Services\\NetBT\\Parameters\\Interfaces'
  $any = $false
  Get-ChildItem $base -ErrorAction SilentlyContinue | Where-Object { $_.PSChildName -like 'Tcpip_*' } | ForEach-Object {
    $p = Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue
    if ($p.NetbiosOptions -eq 2) { $any = $true }
  }
  if ($any) { 'YES' } else { 'NO' }
`;

export const disableNetbiosTweak: TweakImplementation = {
  id: 'network.disable-netbios',
  category: 'network',
  name: 'NetBIOS over TCP kapat',
  description:
    'Tüm aktif NIC arayüzlerinde NetbiosOptions=2 — legacy isim çözümleme broadcast loop\'u susar. Modern DNS akışı bozulmaz.',
  risk: 'safe',
  reversible: true,
  requiresRestart: false,
  apply: async () => {
    const r = await runPowerShell(PS_APPLY, { timeoutMs: 12_000 });
    if (!r.ok) return { ok: false, message: 'NetBT yazımı başarısız', details: r.stderr };
    const m = r.stdout.match(/OK\s+(\d+)/);
    const n = m ? Number(m[1]) : 0;
    return n > 0
      ? { ok: true, message: `${n} arayüzde NetBIOS kapatıldı` }
      : { ok: false, message: 'NetBT arayüzü bulunamadı' };
  },
  revert: async () => {
    const r = await runPowerShell(PS_REVERT, { timeoutMs: 12_000 });
    return r.ok
      ? { ok: true, message: 'NetBIOS varsayılan moda döndü' }
      : { ok: false, message: 'Geri alınamadı', details: r.stderr };
  },
  check: async () => {
    const r = await runPowerShell(PS_CHECK, { timeoutMs: 6_000 });
    return r.ok && /YES/.test(r.stdout);
  },
  isAvailable: async () => {
    const has = await anyNetbtInterfaceExists();
    return has
      ? { available: true }
      : { available: false, reason: 'NetBT arayüz kaydı yok — devre dışı bırakılacak bağlama yok.' };
  }
};
