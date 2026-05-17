import { registryToggle } from '../helpers';

const DESKTOP = 'HKCU\\Control Panel\\Desktop';

/**
 * MenuShowDelay = 0. Default 400ms. This is the delay before nested menus
 * (start menu fly-outs, right-click submenus) animate in. It's the most
 * cited "Windows feels sluggish" tweak — visually very perceivable, even
 * though it doesn't touch real game frame timing.
 */
export const menuShowDelayTweak = registryToggle({
  id: 'gaming.menu-show-delay',
  category: 'gaming',
  name: 'Menü gecikmesi = 0',
  description:
    'MenuShowDelay = 0 — alt menülerin açılma gecikmesi sıfırlanır. Sağ tık ve start menüsü anında genişler.',
  risk: 'safe',
  reversible: true,
  requiresRestart: false,
  applied: [{ key: DESKTOP, name: 'MenuShowDelay', type: 'REG_SZ', data: '0' }],
  revert: [
    {
      key: DESKTOP,
      name: 'MenuShowDelay',
      type: 'REG_SZ',
      defaultData: '400'
    }
  ]
});
