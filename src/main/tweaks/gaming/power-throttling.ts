import { registryToggle } from '../helpers';

const POWER_THROTTLING =
  'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Power\\PowerThrottling';

/**
 * PowerThrottlingOff = 1 — disables the Windows EcoQoS / Power Throttling
 * feature globally. Power Throttling can drop background processes onto
 * efficient (E) cores; with this off, any process Windows decides is
 * "background" still gets full P-core access.
 *
 * This is most useful on hybrid CPUs (12th gen+) where Windows is sometimes
 * over-eager about parking game logic threads on E-cores.
 */
export const powerThrottlingOffTweak = registryToggle({
  id: 'gaming.disable-power-throttling',
  category: 'gaming',
  name: 'Power throttling kapat',
  description:
    "PowerThrottlingOff = 1 — Windows'un arka plan thread'lerini verimlilik çekirdeklerine sıkıştırmasını engeller. Hybrid CPU'larda fark yaratır.",
  risk: 'safe',
  reversible: true,
  requiresRestart: false,
  reference:
    'https://learn.microsoft.com/windows/win32/api/processthreadsapi/ne-processthreadsapi-process_information_class',
  applied: [
    {
      key: POWER_THROTTLING,
      name: 'PowerThrottlingOff',
      type: 'REG_DWORD',
      data: 1
    }
  ],
  revert: [{ key: POWER_THROTTLING, name: 'PowerThrottlingOff', remove: true }]
});
