import { registryToggle } from '../helpers';

const ADVANCED =
  'HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced';

/**
 * Kill Win11's Snap Assist + window snapping suggestions popups.
 *
 * Whenever you drag a window near a screen edge or hit Win+arrow, the
 * shell pops up snap suggestion overlays — a small but real DWM cost,
 * and the overlay animation steals a few frames worth of paint time.
 * The "Snap Layouts" hover-on-maximize-button popup is also driven from
 * here.
 *
 * Combined keys (all three needed for full kill):
 *   - SnapAssist = 0       (no auto-fill suggestions when snapping)
 *   - DITest = 0           (deprecated but still queried by old code)
 *   - EnableSnapBar = 0    (Win11 hover-popup on maximize button)
 *   - EnableSnapAssistFlyout = 0 (Win11 keyboard layout suggestions)
 */
export const disableSnapAssistTweak = registryToggle({
  id: 'gaming.disable-snap-assist',
  category: 'gaming',
  name: 'Snap Assist + layouts kapat',
  description:
    'Snap Assist suggestion overlay\'leri + Win11 maximize-button hover popup\'ı kapanır. Pencere etkileşimi anında olur, DWM yükü düşer.',
  risk: 'safe',
  reversible: true,
  requiresRestart: false,
  applied: [
    { key: ADVANCED, name: 'SnapAssist', type: 'REG_DWORD', data: 0 },
    { key: ADVANCED, name: 'EnableSnapBar', type: 'REG_DWORD', data: 0 },
    { key: ADVANCED, name: 'EnableSnapAssistFlyout', type: 'REG_DWORD', data: 0 },
    { key: ADVANCED, name: 'JointResize', type: 'REG_DWORD', data: 0 }
  ],
  revert: [
    { key: ADVANCED, name: 'SnapAssist', type: 'REG_DWORD', defaultData: 1 },
    { key: ADVANCED, name: 'EnableSnapBar', type: 'REG_DWORD', defaultData: 1 },
    { key: ADVANCED, name: 'EnableSnapAssistFlyout', type: 'REG_DWORD', defaultData: 1 },
    { key: ADVANCED, name: 'JointResize', type: 'REG_DWORD', defaultData: 1 }
  ]
});
