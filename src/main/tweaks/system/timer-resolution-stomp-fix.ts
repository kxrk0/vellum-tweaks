import { registryToggle } from '../helpers';

const KEY = 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\kernel';

/**
 * Restore the pre-Windows-10-2004 global timer-resolution behavior.
 *
 * Starting with Windows 10 build 2004 (May 2020), `timeBeginPeriod()` was
 * silently changed from a system-wide hint to a per-process one. Win11
 * 24H2 made this even stricter — many games still call `timeBeginPeriod(1)`
 * expecting a 0.5-1ms tick and instead get 15.625ms (the default 64Hz),
 * causing input lag, jitter, and choppy frame pacing despite the game
 * itself running at hundreds of FPS.
 *
 * Setting `GlobalTimerResolutionRequests = 1` tells the kernel (read at
 * boot from ntoskrnl.exe initialisation) to honour any process's
 * `timeBeginPeriod` request system-wide, just like Win10 1909 and earlier.
 * When the requesting process exits the resolution falls back, so there's
 * no permanent CPU/battery cost.
 *
 * This is one of the highest-impact safe tweaks shipping in 2026 because
 * 24H2 broke timer behaviour for an enormous number of competitive games
 * silently — most users don't even know they're affected.
 */
export const timerResolutionStompFixTweak = registryToggle({
  id: 'system.timer-resolution-stomp-fix',
  category: 'system',
  name: 'Timer çözünürlüğü: global mod (Win10 2004+ / Win11 24H2 fix)',
  description:
    "Oyunların timeBeginPeriod() çağrısı global olarak honour edilir. Win11 24H2'nin sessizce kırdığı 0.5-1ms timer tick davranışı geri yüklenir. Yeniden başlatma gerek.",
  risk: 'safe',
  reversible: true,
  requiresRestart: true,
  reference: 'https://williamsmale.com/blog/tech/windows-11-lying-to-games/',
  applied: [
    { key: KEY, name: 'GlobalTimerResolutionRequests', type: 'REG_DWORD', data: 1 }
  ],
  revert: [
    { key: KEY, name: 'GlobalTimerResolutionRequests', remove: true }
  ]
});
