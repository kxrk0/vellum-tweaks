import { runPowerShell } from '../../core/powershell';
import type { TweakImplementation } from '../types';

/**
 * Disable TCP Receive Window Auto-Tuning on the Internet template. With
 * it on, Windows scales the receive window up and down based on observed
 * RTT — fine for browsing, problematic for game traffic where packet
 * cadence is small and consistent: the window scaler keeps "learning" and
 * occasionally over-buffers, surfacing as a brief latency spike.
 *
 * Setting it to Disabled pins the window at the connection's negotiated
 * size and removes that source of jitter.
 */
export const tcpAutotuningDisableTweak: TweakImplementation = {
  id: 'network.tcp-autotuning-disable',
  category: 'network',
  name: 'TCP Auto-Tuning kapat',
  description:
    "Receive Window Auto-Tuning Internet profilinde kapatılır. Pencere boyutu sabit kalır, jitter'da TCP-kaynaklı dalgalanma azalır.",
  risk: 'moderate',
  reversible: true,
  requiresRestart: false,
  reference:
    'https://learn.microsoft.com/powershell/module/nettcpip/set-nettcpsetting',
  apply: async () => {
    const r = await runPowerShell(
      `Set-NetTCPSetting -SettingName Internet -AutoTuningLevelLocal Disabled -ErrorAction Stop; 'OK'`,
      { timeoutMs: 10_000 }
    );
    return r.ok
      ? { ok: true, message: 'TCP auto-tuning kapatıldı' }
      : { ok: false, message: 'Set-NetTCPSetting fail', details: r.stderr };
  },
  revert: async () => {
    const r = await runPowerShell(
      `Set-NetTCPSetting -SettingName Internet -AutoTuningLevelLocal Normal -ErrorAction Stop; 'OK'`,
      { timeoutMs: 10_000 }
    );
    return r.ok
      ? { ok: true, message: 'TCP auto-tuning Normal\'e döndü' }
      : { ok: false, message: 'Geri alınamadı', details: r.stderr };
  },
  check: async () => {
    const r = await runPowerShell(
      `(Get-NetTCPSetting -SettingName Internet).AutoTuningLevelLocal`,
      { timeoutMs: 6_000 }
    );
    return r.ok && /Disabled/i.test(r.stdout);
  }
};
