import { registryToggle } from '../helpers';

const WINDOWS_AI = 'HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows\\WindowsAI';

// Reference: https://learn.microsoft.com/windows/client-management/manage-recall
export const recallTweak = registryToggle({
  id: 'privacy.disable-recall',
  category: 'privacy',
  name: 'Recall AI ekran kayıtlarını kapat',
  description:
    'Win11 24H2+ Recall özelliği ekranınızı periyodik olarak kaydeder. DisableAIDataAnalysis=1 bu davranışı tamamen engeller.',
  risk: 'safe',
  reversible: true,
  requiresRestart: false,
  reference:
    'https://learn.microsoft.com/windows/client-management/manage-recall',
  applied: [
    { key: WINDOWS_AI, name: 'DisableAIDataAnalysis', type: 'REG_DWORD', data: 1 }
  ],
  revert: [{ key: WINDOWS_AI, name: 'DisableAIDataAnalysis', defaultData: 0 }]
});
