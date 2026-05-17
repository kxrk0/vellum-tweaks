import { registryToggle } from '../helpers';

const KEYBOARD = 'HKCU\\Control Panel\\Keyboard';

/**
 * KeyboardDelay = 0  (shortest delay before key starts repeating)
 * KeyboardSpeed = 31 (fastest repeat rate Windows allows)
 *
 * Pure user-space registry; no service restart needed (Windows reads
 * these per-session at logon and on key state change).
 */
export const peripheralsKeyboardRepeatTweak = registryToggle({
  id: 'hardware.peripherals-keyboard-repeat',
  category: 'hardware',
  name: 'Klavye: hızlı tekrar oranı',
  description:
    'Tuş tekrar gecikmesi 0, tekrar hızı maksimum (31). Sohbet ve metin düzenlemede ölçülebilir hız farkı.',
  risk: 'safe',
  reversible: true,
  requiresRestart: false,
  applied: [
    { key: KEYBOARD, name: 'KeyboardDelay', type: 'REG_SZ', data: '0' },
    { key: KEYBOARD, name: 'KeyboardSpeed', type: 'REG_SZ', data: '31' }
  ],
  revert: [
    { key: KEYBOARD, name: 'KeyboardDelay', type: 'REG_SZ', defaultData: '1' },
    { key: KEYBOARD, name: 'KeyboardSpeed', type: 'REG_SZ', defaultData: '31' }
  ]
});
