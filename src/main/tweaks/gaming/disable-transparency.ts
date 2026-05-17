import { registryToggle } from '../helpers';

const PERSONALIZE =
  'HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize';

/**
 * Disable transparency / acrylic effects in the Windows shell.
 *
 * Win11's start menu, taskbar, and Settings panes use real-time GPU blur
 * (acrylic). On a 4K display that's a non-trivial per-frame GPU cost and
 * adds composition work to DWM exactly when you don't want it (alt-tab
 * back to the desktop). Killing transparency drops shell render time and
 * lowers DWM's GPU footprint by a measurable few percent.
 *
 * Visually: surfaces become opaque charcoal instead of frosted glass.
 */
export const disableTransparencyTweak = registryToggle({
  id: 'gaming.disable-transparency',
  category: 'gaming',
  name: 'Transparency efektleri kapat',
  description:
    "Start menu / taskbar / Settings'in canlı blur'u kapanır. Surface'lar opak olur, DWM kompozisyon yükü düşer.",
  risk: 'safe',
  reversible: true,
  requiresRestart: false,
  applied: [
    { key: PERSONALIZE, name: 'EnableTransparency', type: 'REG_DWORD', data: 0 }
  ],
  revert: [
    {
      key: PERSONALIZE,
      name: 'EnableTransparency',
      type: 'REG_DWORD',
      defaultData: 1
    }
  ]
});
