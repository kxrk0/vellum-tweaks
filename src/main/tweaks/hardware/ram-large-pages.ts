import { registryToggle } from '../helpers';

const MM = 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Memory Management';

/**
 * DisablePageCombining=1 — turn off Windows' kernel page combining /
 * memory dedup feature. Each process keeps its own physical RAM copies
 * which slightly raises memory use but eliminates the periodic CPU work
 * the combiner does to find dedup candidates.
 *
 * Sweet spot: 32GB+ workstations where memory is plentiful and any
 * background CPU work is unwelcome during gameplay.
 */
export const ramLargePagesTweak = registryToggle({
  id: 'hardware.ram-page-combining-off',
  category: 'hardware',
  name: 'RAM: page combining kapat',
  description:
    "DisablePageCombining=1 — kernel'in periyodik dedup taraması kapatılır. CPU spike'ları azalır, biraz fazla RAM kullanır.",
  risk: 'moderate',
  reversible: true,
  requiresRestart: true,
  applied: [{ key: MM, name: 'DisablePageCombining', type: 'REG_DWORD', data: 1 }],
  revert: [{ key: MM, name: 'DisablePageCombining', remove: true }]
});
