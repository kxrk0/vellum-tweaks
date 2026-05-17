import { registryToggle } from '../helpers';

const PRIORITY = 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\PriorityControl';

/**
 * Win32PrioritySeparation = 26 (0x1A) — short, variable, foreground gets 3x.
 * Default in Windows 11 desktop is 0x02 (long, fixed, foreground 2x). The
 * gaming-friendly setting biases the scheduler toward whichever process holds
 * the foreground window — usually the active game.
 */
export const cpuPrioritySeparationTweak = registryToggle({
  id: 'gaming.cpu-priority-separation',
  category: 'gaming',
  name: 'Ön plan CPU önceliği',
  description:
    "Win32PrioritySeparation = 26 — Windows scheduler'ı ön plan penceresine (oyun) daha agresif zaman dilimi verir.",
  risk: 'moderate',
  reversible: true,
  requiresRestart: false,
  reference:
    'https://learn.microsoft.com/windows/win32/api/processthreadsapi/nf-processthreadsapi-setpriorityclass',
  applied: [
    { key: PRIORITY, name: 'Win32PrioritySeparation', type: 'REG_DWORD', data: 26 }
  ],
  revert: [{ key: PRIORITY, name: 'Win32PrioritySeparation', defaultData: 2 }]
});
