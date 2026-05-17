import { registryToggle } from '../helpers';

const MEMORY_MGMT =
  'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Memory Management';

/**
 * Disable CPU side-channel mitigations (Spectre v2, Meltdown, MDS, ZombieLoad).
 *
 * Windows ships with kernel-level mitigations for the Spectre/Meltdown
 * family of CPU side-channel attacks. Each mitigation imposes a small
 * scheduling-path cost; cumulatively they're the biggest single source
 * of post-2018 CPU performance regression. Microsoft's own KB documents
 * 5-10% CPU-bound performance recovery from disabling them, and on older
 * 6th-7th gen Intel chips the gain can hit 15-20%.
 *
 * The price is real and serious: any unprivileged code can read kernel
 * memory and other processes' memory via cache-timing tricks. JavaScript
 * in a browser tab, a USB drive's autorun, a malicious add-on — all
 * become potentially capable of leaking secrets.
 *
 * We expose this as `risk: advanced` with the strongest possible warning.
 * Single-user gaming desktops with disciplined browsing habits are the
 * intended audience. Anything multi-tenant, work, or VM-running stays on
 * stock mitigations.
 */
export const cpuMitigationsOffTweak = registryToggle({
  id: 'hardware.cpu-mitigations-off',
  category: 'hardware',
  name: 'CPU mitigations kapat (Spectre/Meltdown)',
  description:
    "Spectre v2 + Meltdown + MDS yan-kanal koruması kapatılır. Eski Intel'de %15-20'ye kadar CPU geri kazanılır.",
  risk: 'advanced',
  reversible: true,
  requiresRestart: true,
  reference:
    'https://learn.microsoft.com/windows-server/security/cve-2017-5715-systemguard-tls',
  applied: [
    {
      key: MEMORY_MGMT,
      name: 'FeatureSettingsOverride',
      type: 'REG_DWORD',
      data: 3
    },
    {
      key: MEMORY_MGMT,
      name: 'FeatureSettingsOverrideMask',
      type: 'REG_DWORD',
      data: 3
    }
  ],
  revert: [
    { key: MEMORY_MGMT, name: 'FeatureSettingsOverride', remove: true },
    { key: MEMORY_MGMT, name: 'FeatureSettingsOverrideMask', remove: true }
  ]
});
