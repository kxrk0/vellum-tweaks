import { runPowerShell } from '../../core/powershell';
import type { TweakImplementation } from '../types';

const TCPIP_INTERFACES =
  'HKLM\\SYSTEM\\CurrentControlSet\\Services\\Tcpip\\Parameters\\Interfaces';

/**
 * Apply TcpAckFrequency=1 + TCPNoDelay=1 across every active NIC. This
 * disables Nagle's algorithm and delayed ACKs at the TCP layer, which
 * removes ~40ms of latency from small twitch packets in competitive games.
 *
 * Per-NIC values live under interface GUID subkeys, so we have to enumerate
 * them with PowerShell instead of using the static registryToggle helper.
 */
const PS_APPLY = `
  $base = 'HKLM:\\SYSTEM\\CurrentControlSet\\Services\\Tcpip\\Parameters\\Interfaces'
  $count = 0
  Get-ChildItem $base -ErrorAction SilentlyContinue | ForEach-Object {
    try {
      Set-ItemProperty -Path $_.PSPath -Name 'TcpAckFrequency' -Type DWord -Value 1 -ErrorAction Stop
      Set-ItemProperty -Path $_.PSPath -Name 'TCPNoDelay'      -Type DWord -Value 1 -ErrorAction Stop
      $count++
    } catch {}
  }
  "OK $count"
`;

const PS_REVERT = `
  $base = 'HKLM:\\SYSTEM\\CurrentControlSet\\Services\\Tcpip\\Parameters\\Interfaces'
  Get-ChildItem $base -ErrorAction SilentlyContinue | ForEach-Object {
    Remove-ItemProperty -Path $_.PSPath -Name 'TcpAckFrequency' -ErrorAction SilentlyContinue
    Remove-ItemProperty -Path $_.PSPath -Name 'TCPNoDelay'      -ErrorAction SilentlyContinue
  }
  'OK'
`;

const PS_CHECK = `
  $base = 'HKLM:\\SYSTEM\\CurrentControlSet\\Services\\Tcpip\\Parameters\\Interfaces'
  $any = $false
  Get-ChildItem $base -ErrorAction SilentlyContinue | ForEach-Object {
    $p = Get-ItemProperty -Path $_.PSPath -ErrorAction SilentlyContinue
    if ($p.TcpAckFrequency -eq 1 -and $p.TCPNoDelay -eq 1) { $any = $true }
  }
  if ($any) { 'YES' } else { 'NO' }
`;

export const tcpAckFrequencyTweak: TweakImplementation = {
  id: 'gaming.tcp-ack-frequency',
  category: 'gaming',
  name: 'Düşük gecikmeli TCP (her NIC)',
  description:
    "Tüm aktif ağ adaptörlerinde TcpAckFrequency=1 ve TCPNoDelay=1 — Nagle ve gecikmiş ACK'ları kapatır, küçük twitch paketlerinden ~40ms latency düşürür.",
  risk: 'moderate',
  reversible: true,
  requiresRestart: false,
  reference:
    'https://learn.microsoft.com/windows-server/networking/technologies/network-subsystem/net-sub-performance-tuning-nics',
  apply: async () => {
    const r = await runPowerShell(PS_APPLY, { timeoutMs: 12_000 });
    if (!r.ok) {
      return {
        ok: false,
        message: 'TCP ayarları yazılamadı',
        details: r.stderr || r.stdout
      };
    }
    const m = r.stdout.match(/OK\s+(\d+)/);
    const count = m ? Number(m[1]) : 0;
    return {
      ok: count > 0,
      message:
        count > 0
          ? `${count} NIC için TCP latency ayarları yazıldı`
          : 'Hiç NIC bulunamadı'
    };
  },
  revert: async () => {
    const r = await runPowerShell(PS_REVERT, { timeoutMs: 12_000 });
    return r.ok
      ? { ok: true, message: 'Tüm NIC TCP override değerleri silindi' }
      : { ok: false, message: 'Geri alınamadı', details: r.stderr };
  },
  check: async () => {
    const r = await runPowerShell(PS_CHECK, { timeoutMs: 8_000 });
    return r.ok && /YES/.test(r.stdout);
  }
};
