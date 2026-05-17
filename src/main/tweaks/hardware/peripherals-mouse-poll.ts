import { registryToggle } from '../helpers';

const MOUCLASS = 'HKLM\\SYSTEM\\CurrentControlSet\\Services\\mouclass\\Parameters';

/**
 * MouseDataQueueSize bumped from default 100 → 200 so the kernel can
 * queue more raw mouse events without dropping any when a high-polling
 * mouse spams reports. Pairs naturally with 1000Hz hardware.
 */
export const peripheralsMousePollTweak = registryToggle({
  id: 'hardware.peripherals-mouse-poll',
  category: 'hardware',
  name: 'Mouse: HID queue genişlet',
  description:
    'mouclass MouseDataQueueSize=200 — yüksek polling rate\'li farelerde event drop riskini düşürür.',
  risk: 'safe',
  reversible: true,
  requiresRestart: true,
  applied: [
    { key: MOUCLASS, name: 'MouseDataQueueSize', type: 'REG_DWORD', data: 200 }
  ],
  revert: [{ key: MOUCLASS, name: 'MouseDataQueueSize', defaultData: 100 }]
});
