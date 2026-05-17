import { backupMultipleKeys } from '../../core/backup';
import { applyValues, deleteValue, valueEquals, type RegValueSpec } from '../../core/registry';
import { runPowerShell } from '../../core/powershell';
import type { TweakImplementation } from '../types';

const TCPIP_IFACES = 'HKLM\\SYSTEM\\CurrentControlSet\\Services\\Tcpip\\Parameters\\Interfaces';

async function listInterfaces(): Promise<string[]> {
  const ps = `
    $base = 'HKLM:\\SYSTEM\\CurrentControlSet\\Services\\Tcpip\\Parameters\\Interfaces'
    Get-ChildItem $base | ForEach-Object { $_.PSChildName }
  `;
  const r = await runPowerShell(ps, { timeoutMs: 10_000 });
  if (!r.ok) return [];
  return r.stdout
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

// Reference:
//   https://learn.microsoft.com/windows/win32/api/wininet/nf-wininet-internetsetoption (TcpAckFrequency)
//   https://learn.microsoft.com/troubleshoot/windows-server/networking/disable-tcp-ip-task-offload
export const nagleTweak: TweakImplementation = {
  id: 'network.disable-nagle',
  category: 'network',
  name: 'Nagle algoritmasını kapat',
  description:
    'TcpAckFrequency=1 ve TCPNoDelay=1 ayarları küçük TCP paketlerinin biriktirilmeden gönderilmesini sağlar. Çevrimiçi oyunlarda gecikmeyi azaltır.',
  risk: 'safe',
  reversible: true,
  requiresRestart: true,
  reference: 'https://learn.microsoft.com/windows-hardware/drivers/network/registry-information-for-tcp-ip',

  apply: async () => {
    const ifaces = await listInterfaces();
    if (ifaces.length === 0) {
      return { ok: false, message: 'TCP/IP arayüzleri okunamadı (admin gerekli olabilir).' };
    }
    const keys = ifaces.map((g) => `${TCPIP_IFACES}\\${g}`);
    await backupMultipleKeys(keys, 'network.disable-nagle');

    const specs: RegValueSpec[] = [];
    for (const k of keys) {
      specs.push({ key: k, name: 'TcpAckFrequency', type: 'REG_DWORD', data: 1 });
      specs.push({ key: k, name: 'TCPNoDelay', type: 'REG_DWORD', data: 1 });
      specs.push({ key: k, name: 'TcpDelAckTicks', type: 'REG_DWORD', data: 0 });
    }
    const r = await applyValues(specs);
    return r.ok
      ? { ok: true, message: `${ifaces.length} arayüze uygulandı`, details: r.details.join('\n') }
      : { ok: false, message: 'Bazı arayüzlere yazılamadı', details: r.details.join('\n') };
  },

  revert: async () => {
    const ifaces = await listInterfaces();
    const lines: string[] = [];
    let ok = true;
    for (const g of ifaces) {
      const key = `${TCPIP_IFACES}\\${g}`;
      for (const name of ['TcpAckFrequency', 'TCPNoDelay', 'TcpDelAckTicks']) {
        const r = await deleteValue(key, name);
        lines.push(`${r ? '✓' : '✗'} delete ${key}\\${name}`);
        if (!r) ok = false;
      }
    }
    return { ok, message: ok ? 'Geri alındı' : 'Bazı değerler kalmış olabilir', details: lines.join('\n') };
  },

  check: async () => {
    const ifaces = await listInterfaces();
    if (ifaces.length === 0) return false;
    for (const g of ifaces) {
      const key = `${TCPIP_IFACES}\\${g}`;
      const ok =
        (await valueEquals({ key, name: 'TcpAckFrequency', type: 'REG_DWORD', data: 1 })) &&
        (await valueEquals({ key, name: 'TCPNoDelay', type: 'REG_DWORD', data: 1 })) &&
        (await valueEquals({ key, name: 'TcpDelAckTicks', type: 'REG_DWORD', data: 0 }));
      if (!ok) return false;
    }
    return true;
  }
};
