import { registryToggle } from '../helpers';

const KERNEL = 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Memory Management';

/**
 * DisablePagingExecutive=1 forces the kernel and its drivers to stay
 * resident in physical RAM instead of being paged out. On 16GB+ systems
 * this trims occasional disk-stall hiccups when a kernel structure has
 * been swapped out and is suddenly referenced.
 */
export const cpuThrottleDisableTweak = registryToggle({
  id: 'hardware.cpu-disable-paging-executive',
  category: 'hardware',
  name: 'Kernel: paging executive kapat',
  description:
    "DisablePagingExecutive=1 — Windows kernel'inin RAM'de sabit kalmasını söyler. 16GB+ sistemlerde mikro-stutter düşer.",
  risk: 'moderate',
  reversible: true,
  requiresRestart: true,
  reference:
    'https://learn.microsoft.com/windows/win32/sysinfo/registry-values-for-the-memory-management-key',
  applied: [
    { key: KERNEL, name: 'DisablePagingExecutive', type: 'REG_DWORD', data: 1 }
  ],
  revert: [{ key: KERNEL, name: 'DisablePagingExecutive', defaultData: 0 }]
});
