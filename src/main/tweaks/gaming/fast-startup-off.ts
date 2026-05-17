import { registryToggle } from '../helpers';

const POWER = 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Power';

/**
 * Disable Windows "Fast Startup" (HiberbootEnabled = 0).
 *
 * Fast Startup combines a normal logoff with a kernel-level hibernation:
 * on shutdown Windows writes the kernel session to hiberfil.sys, on next
 * boot it restores from there instead of doing a clean cold boot. It's a
 * 5-10s wall-clock saving — at the cost of carrying device-driver state
 * across boots, including all the half-stuck NIC + USB + GPU state that
 * accumulates during a session.
 *
 * Disabling it makes every boot a clean boot. Cost: ~5s slower power-on.
 * Win: peripherals re-enumerate properly, drivers don't drift, and the
 * "weird stuttering after a few days uptime" phenomenon goes away.
 */
export const fastStartupOffTweak = registryToggle({
  id: 'gaming.fast-startup-off',
  category: 'gaming',
  name: 'Fast Startup kapat',
  description:
    'HiberbootEnabled = 0 — her boot temiz başlar, driver state birikmez. Karşılığında shutdown→boot ~5s uzar.',
  risk: 'safe',
  reversible: true,
  requiresRestart: false,
  reference:
    'https://learn.microsoft.com/windows-hardware/customize/power-settings/configure-hiberboot',
  applied: [
    { key: POWER, name: 'HiberbootEnabled', type: 'REG_DWORD', data: 0 }
  ],
  revert: [
    {
      key: POWER,
      name: 'HiberbootEnabled',
      type: 'REG_DWORD',
      defaultData: 1
    }
  ]
});
