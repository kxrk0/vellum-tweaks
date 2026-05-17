import { registryToggle } from '../helpers';

const MULTIMEDIA = 'HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Multimedia\\SystemProfile';

/**
 * GlobalTimerResolutionRequests = 1 — opts the system into honoring per-process
 * timer resolution requests system-wide (Windows 11 default ignores them in
 * favor of power-saving).  Many games request 0.5ms or 1ms timers via
 * `timeBeginPeriod`. With this on, those calls actually take effect.
 */
export const timerResolutionTweak = registryToggle({
  id: 'gaming.timer-resolution',
  category: 'gaming',
  name: 'Global timer çözünürlüğü',
  description:
    "GlobalTimerResolutionRequests = 1 — Windows 11'in oyunların yüksek çözünürlüklü timer taleplerini onurlandırmasını sağlar.",
  risk: 'moderate',
  reversible: true,
  requiresRestart: true,
  reference:
    'https://learn.microsoft.com/windows/win32/api/timeapi/nf-timeapi-timebeginperiod',
  applied: [
    {
      key: MULTIMEDIA,
      name: 'GlobalTimerResolutionRequests',
      type: 'REG_DWORD',
      data: 1
    }
  ],
  revert: [
    { key: MULTIMEDIA, name: 'GlobalTimerResolutionRequests', remove: true }
  ]
});
