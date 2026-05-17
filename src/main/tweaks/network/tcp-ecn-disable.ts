import { runPowerShell } from '../../core/powershell';
import type { TweakImplementation } from '../types';

/**
 * Force TCP Explicit Congestion Notification off. ECN is a router/host
 * negotiation that lets routers signal congestion via packet flags
 * instead of dropping packets. In theory it lowers retransmit overhead;
 * in practice many consumer routers misimplement it and either strip the
 * ECN bits silently or, worse, drop the connection mid-handshake.
 *
 * Win11's default is `Disabled`, but power profiles, GPOs, or third-party
 * "boosters" sometimes flip it to `Enabled`, so explicitly pinning it
 * here is the safer bet for game traffic.
 */
export const tcpEcnDisableTweak: TweakImplementation = {
  id: 'network.tcp-ecn-disable',
  category: 'network',
  name: 'TCP ECN kapat',
  description:
    "ECN Internet profilinde Disabled'a sabitlenir. Yanlış davranan ev router'larından kaynaklı handshake hatalarının önüne geçer.",
  risk: 'safe',
  reversible: true,
  requiresRestart: false,
  reference:
    'https://learn.microsoft.com/powershell/module/nettcpip/set-nettcpsetting',
  apply: async () => {
    const r = await runPowerShell(
      `Set-NetTCPSetting -SettingName Internet -EcnCapability Disabled -ErrorAction Stop; 'OK'`,
      { timeoutMs: 10_000 }
    );
    return r.ok
      ? { ok: true, message: 'TCP ECN kapatıldı' }
      : { ok: false, message: 'Set-NetTCPSetting fail', details: r.stderr };
  },
  revert: async () => {
    const r = await runPowerShell(
      `Set-NetTCPSetting -SettingName Internet -EcnCapability Enabled -ErrorAction Stop; 'OK'`,
      { timeoutMs: 10_000 }
    );
    return r.ok
      ? { ok: true, message: 'ECN tekrar açıldı' }
      : { ok: false, message: 'Geri alınamadı', details: r.stderr };
  },
  check: async () => {
    const r = await runPowerShell(
      `(Get-NetTCPSetting -SettingName Internet).EcnCapability`,
      { timeoutMs: 6_000 }
    );
    return r.ok && /Disabled/i.test(r.stdout);
  }
};
