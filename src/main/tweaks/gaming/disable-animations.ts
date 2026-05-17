import { registryToggle } from '../helpers';

const WINDOW_METRICS = 'HKCU\\Control Panel\\Desktop\\WindowMetrics';
const ADVANCED =
  'HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced';
const DESKTOP = 'HKCU\\Control Panel\\Desktop';

/**
 * Kill window minimize/maximize animations + taskbar fade animations.
 *
 * These are the canonical "Windows feels slow" animations: 250-350ms of
 * GPU-driven ease-out on every window state change, every taskbar hover,
 * every menu fade. They aren't expensive on raw GPU time, but they delay
 * keyboard/mouse-to-screen feedback by exactly that 250-350ms window —
 * which is the "this OS feels laggy" sensation users report.
 *
 * - MinAnimate=0: no minimize/maximize zoom animation
 * - TaskbarAnimations=0: no taskbar hover fades
 * - DragFullWindows=1: skip the "outline only" drag fallback (already on)
 */
export const disableAnimationsTweak = registryToggle({
  id: 'gaming.disable-animations',
  category: 'gaming',
  name: 'Pencere animasyonları kapat',
  description:
    'Minimize/maximize zoom + taskbar fade kapatılır. Pencere etkileşimleri 250-350ms gecikmeden kurtulur.',
  risk: 'safe',
  reversible: true,
  requiresRestart: false,
  applied: [
    { key: WINDOW_METRICS, name: 'MinAnimate', type: 'REG_SZ', data: '0' },
    { key: ADVANCED, name: 'TaskbarAnimations', type: 'REG_DWORD', data: 0 },
    { key: DESKTOP, name: 'DragFullWindows', type: 'REG_SZ', data: '1' }
  ],
  revert: [
    {
      key: WINDOW_METRICS,
      name: 'MinAnimate',
      type: 'REG_SZ',
      defaultData: '1'
    },
    {
      key: ADVANCED,
      name: 'TaskbarAnimations',
      type: 'REG_DWORD',
      defaultData: 1
    },
    { key: DESKTOP, name: 'DragFullWindows', remove: true }
  ]
});
