import { registryToggle } from '../helpers';

const DESKTOP = 'HKCU\\Control Panel\\Desktop';
const CONTROL = 'HKLM\\SYSTEM\\CurrentControlSet\\Control';

/**
 * Compress all "wait for app/service to die before forcing it" timers.
 * Defaults are 5s+ and that's the latency you eat every time something
 * hangs — shutdown, alt-F4, "End task". Crunching them down to ~1-2s makes
 * the desktop feel meaningfully snappier in error/recovery flows.
 *
 * - WaitToKillAppTimeout: time the system waits for a hung GUI app
 *   before offering to kill it.
 * - HungAppTimeout: time before "(Not Responding)" gets stamped on the
 *   title bar.
 * - AutoEndTasks: skip the "End task?" dialog entirely on shutdown.
 * - WaitToKillServiceTimeout: same idea but for services.
 */
export const killTimeoutsTweak = registryToggle({
  id: 'gaming.kill-timeouts',
  category: 'gaming',
  name: "Kill timeout'ları kısalt",
  description:
    "Hung app + service kill timeout'ları 1-2s'ye indirilir, AutoEndTasks açılır. Alt-F4 ve kapanış akışı anında biter.",
  risk: 'safe',
  reversible: true,
  requiresRestart: false,
  applied: [
    { key: DESKTOP, name: 'WaitToKillAppTimeout', type: 'REG_SZ', data: '1000' },
    { key: DESKTOP, name: 'HungAppTimeout', type: 'REG_SZ', data: '1000' },
    { key: DESKTOP, name: 'AutoEndTasks', type: 'REG_SZ', data: '1' },
    {
      key: CONTROL,
      name: 'WaitToKillServiceTimeout',
      type: 'REG_SZ',
      data: '2000'
    }
  ],
  revert: [
    { key: DESKTOP, name: 'WaitToKillAppTimeout', type: 'REG_SZ', defaultData: '5000' },
    { key: DESKTOP, name: 'HungAppTimeout', type: 'REG_SZ', defaultData: '5000' },
    { key: DESKTOP, name: 'AutoEndTasks', remove: true },
    {
      key: CONTROL,
      name: 'WaitToKillServiceTimeout',
      type: 'REG_SZ',
      defaultData: '5000'
    }
  ]
});
