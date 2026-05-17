import { runPowerShell } from '../../core/powershell';
import { backupJson } from '../../core/backup';
import type { TweakImplementation } from '../types';

interface DnsSnapshot {
  ifAlias: string;
  servers: string[];
}

async function readDns(): Promise<DnsSnapshot[] | null> {
  const ps = `
    Get-DnsClientServerAddress -AddressFamily IPv4 |
      Where-Object { $_.ServerAddresses.Count -gt 0 -or $_.InterfaceAlias -match '^(Wi-Fi|Ethernet)' } |
      ForEach-Object {
        [PSCustomObject]@{
          IfAlias = $_.InterfaceAlias
          Servers = @($_.ServerAddresses)
        }
      } | ConvertTo-Json -Compress -Depth 5
  `;
  const r = await runPowerShell(ps, { timeoutMs: 10_000 });
  if (!r.ok) return null;
  try {
    const parsed = JSON.parse(r.stdout || '[]');
    const arr = Array.isArray(parsed) ? parsed : [parsed];
    return arr.map((e) => ({
      ifAlias: e.IfAlias as string,
      servers: Array.isArray(e.Servers) ? e.Servers : [e.Servers].filter(Boolean)
    }));
  } catch {
    return null;
  }
}

// Reference: https://www.cloudflare.com/learning/dns/what-is-1.1.1.1/
export const dnsCloudflareTweak: TweakImplementation = {
  id: 'network.dns-cloudflare',
  category: 'network',
  name: 'DNS sunucusunu Cloudflare\'a ayarla (1.1.1.1)',
  description:
    'Tüm fiziksel ağ arayüzlerinde DNS\'i 1.1.1.1 / 1.0.0.1 Cloudflare DNS\'e çevirir. Geri alındığında DHCP\'den otomatik DNS alır.',
  risk: 'safe',
  reversible: true,
  requiresRestart: false,
  reference: 'https://www.cloudflare.com/learning/dns/what-is-1.1.1.1/',

  apply: async () => {
    const before = await readDns();
    if (before) backupJson('network.dns-cloudflare', before);
    const ps = `
      Get-NetAdapter -Physical | Where-Object Status -eq 'Up' | ForEach-Object {
        Set-DnsClientServerAddress -InterfaceIndex $_.InterfaceIndex -ServerAddresses ('1.1.1.1','1.0.0.1') -ErrorAction SilentlyContinue
      }
      Clear-DnsClientCache
      'OK'
    `;
    const r = await runPowerShell(ps, { timeoutMs: 20_000 });
    return r.ok && r.stdout.includes('OK')
      ? { ok: true, message: 'DNS Cloudflare\'a (1.1.1.1) ayarlandı' }
      : { ok: false, message: r.stderr || r.stdout };
  },
  revert: async () => {
    const ps = `
      Get-NetAdapter -Physical | ForEach-Object {
        Set-DnsClientServerAddress -InterfaceIndex $_.InterfaceIndex -ResetServerAddresses -ErrorAction SilentlyContinue
      }
      Clear-DnsClientCache
      'OK'
    `;
    const r = await runPowerShell(ps, { timeoutMs: 20_000 });
    return r.ok ? { ok: true, message: 'DNS DHCP\'ye döndürüldü' } : { ok: false, message: r.stderr };
  },
  check: async () => {
    const cur = await readDns();
    if (!cur || cur.length === 0) return false;
    return cur.some((c) => c.servers.includes('1.1.1.1'));
  }
};
