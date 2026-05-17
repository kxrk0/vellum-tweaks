import { registryToggle } from '../helpers';

const USB = 'HKLM\\SYSTEM\\CurrentControlSet\\Services\\USB';

/**
 * Disable USB Selective Suspend at the kernel service level.
 *
 * USB Selective Suspend lets each USB device drop into a low-power state
 * when idle and wake on demand. The wake transition is ~1-2ms — fine for
 * keyboards on a desk, awful for high-poll-rate gaming mice/keyboards
 * where a single wake during a clutch moment is exactly the kind of
 * "phantom" input lag players notice and can't reproduce.
 *
 * Writing DisableSelectiveSuspend=1 under the USB service key forces all
 * USB devices to stay powered. The active power plan still has its own
 * "USB selective suspend" toggle, but that is per-power-plan; the kernel
 * service flag is global.
 */
export const usbPowerSavingOffTweak = registryToggle({
  id: 'hardware.usb-power-saving-off',
  category: 'hardware',
  name: 'USB power saving kapat',
  description:
    "Tüm USB cihazların selective suspend'i devre dışı kalır. Mouse/klavye wake gecikmesi sıfırlanır.",
  risk: 'safe',
  reversible: true,
  requiresRestart: false,
  applied: [
    {
      key: USB,
      name: 'DisableSelectiveSuspend',
      type: 'REG_DWORD',
      data: 1
    }
  ],
  revert: [{ key: USB, name: 'DisableSelectiveSuspend', remove: true }]
});
