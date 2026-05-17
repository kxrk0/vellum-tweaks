import { registryToggle } from '../helpers';

const BG_APPS_HKCU =
  'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\BackgroundAccessApplications';
const SEARCH_HKCU = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Search';
const BG_APPS_HKLM =
  'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\BackgroundAccessApplications';

/**
 * Disable Windows "background apps" (UWP/MSIX packaged apps that get to run
 * outside their foreground window). Even with most modern UWP apps gone,
 * Windows still wakes the broker periodically to poll the manifest list,
 * which costs DPC + a chunk of RAM. Killing the toggle stops the wake-up
 * cycle entirely.
 *
 * We write to both HKCU (per-user setting visible in Settings → Privacy →
 * Background apps) and the policy key under HKLM, plus the Search
 * background toggle that Cortana/Search uses for indexing background work.
 */
export const disableBgAppsTweak = registryToggle({
  id: 'gaming.disable-bg-apps',
  category: 'gaming',
  name: 'Background apps kapat',
  description:
    "UWP arka plan uygulamaları + Search background broker'ı kapatılır. DPC dalgaları azalır, idle güç tüketimi düşer.",
  risk: 'safe',
  reversible: true,
  requiresRestart: false,
  applied: [
    {
      key: BG_APPS_HKCU,
      name: 'GlobalUserDisabled',
      type: 'REG_DWORD',
      data: 1
    },
    {
      key: SEARCH_HKCU,
      name: 'BackgroundAppGlobalToggle',
      type: 'REG_DWORD',
      data: 0
    },
    {
      key: BG_APPS_HKLM,
      name: 'BackgroundAppGlobalToggle',
      type: 'REG_DWORD',
      data: 0
    }
  ],
  revert: [
    { key: BG_APPS_HKCU, name: 'GlobalUserDisabled', remove: true },
    {
      key: SEARCH_HKCU,
      name: 'BackgroundAppGlobalToggle',
      type: 'REG_DWORD',
      defaultData: 1
    },
    { key: BG_APPS_HKLM, name: 'BackgroundAppGlobalToggle', remove: true }
  ]
});
