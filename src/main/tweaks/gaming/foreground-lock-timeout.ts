import { registryToggle } from '../helpers';

const DESKTOP = 'HKCU\\Control Panel\\Desktop';

/**
 * ForegroundLockTimeout = 0. Default is 200000ms (200s), which is the
 * window during which Windows refuses to give a freshly-launched process
 * focus if the user is "actively" using something else. In practice this
 * means alt-tab + double-clicking a binary takes a tick to react. Zeroing
 * the timeout makes focus-switches instant — measurable in the dot-chase
 * test against an unmodified Win11 install.
 *
 * The user explicitly asked for "input lag fix" so we ship this wide-open.
 */
export const foregroundLockTimeoutTweak = registryToggle({
  id: 'gaming.foreground-lock-timeout',
  category: 'gaming',
  name: 'Foreground lock = 0',
  description:
    "ForegroundLockTimeout = 0 — alt-tab ve yeni süreçlere odak verme bekleme süresi sıfırlanır. Pencere değişikliği anında olur.",
  risk: 'safe',
  reversible: true,
  requiresRestart: false,
  reference:
    'https://learn.microsoft.com/windows/win32/api/winuser/nf-winuser-systemparametersinfow',
  applied: [
    {
      key: DESKTOP,
      name: 'ForegroundLockTimeout',
      type: 'REG_DWORD',
      data: 0
    }
  ],
  revert: [
    {
      key: DESKTOP,
      name: 'ForegroundLockTimeout',
      type: 'REG_DWORD',
      defaultData: 200000
    }
  ]
});
