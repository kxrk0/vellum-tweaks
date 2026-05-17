import { registryToggle } from '../helpers';

const MULTIMEDIA = 'HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Multimedia\\SystemProfile';
const GAMES_PROFILE =
  'HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Multimedia\\SystemProfile\\Tasks\\Games';

// Reference: https://learn.microsoft.com/windows/win32/procthread/multimedia-class-scheduler-service
export const networkThrottlingTweak = registryToggle({
  id: 'network.disable-throttling',
  category: 'network',
  name: 'Ağ kısıtlamasını kapat',
  description:
    'NetworkThrottlingIndex multimedia trafik için varsayılan 10 paket/ms sınırını kaldırır. Yüksek bant genişliğine bağlı uygulamalarda fark yaratır.',
  risk: 'safe',
  reversible: true,
  requiresRestart: false,
  reference: 'https://learn.microsoft.com/windows/win32/procthread/multimedia-class-scheduler-service',
  applied: [
    { key: MULTIMEDIA, name: 'NetworkThrottlingIndex', type: 'REG_DWORD', data: 0xffffffff }
  ],
  revert: [{ key: MULTIMEDIA, name: 'NetworkThrottlingIndex', defaultData: 10 }]
});

export const systemResponsivenessTweak = registryToggle({
  id: 'gaming.system-responsiveness',
  category: 'gaming',
  name: 'Sistem yanıt verme önceliği',
  description:
    "SystemResponsiveness=0 multimedia/oyun thread'lerine CPU'nun %100'ünü kullanma izni verir (varsayılan %80).",
  risk: 'safe',
  reversible: true,
  requiresRestart: false,
  applied: [{ key: MULTIMEDIA, name: 'SystemResponsiveness', type: 'REG_DWORD', data: 0 }],
  revert: [{ key: MULTIMEDIA, name: 'SystemResponsiveness', defaultData: 20 }]
});

export const mmcssGamesTweak = registryToggle({
  id: 'gaming.mmcss-games',
  category: 'gaming',
  name: 'MMCSS oyun profili',
  description:
    "Games MMCSS profili için GPU/CPU önceliklerini yükseltir: Priority=6, GPU Priority=8, Scheduling Category=High.",
  risk: 'safe',
  reversible: true,
  requiresRestart: false,
  applied: [
    { key: GAMES_PROFILE, name: 'GPU Priority', type: 'REG_DWORD', data: 8 },
    { key: GAMES_PROFILE, name: 'Priority', type: 'REG_DWORD', data: 6 },
    { key: GAMES_PROFILE, name: 'Scheduling Category', type: 'REG_SZ', data: 'High' },
    { key: GAMES_PROFILE, name: 'SFIO Priority', type: 'REG_SZ', data: 'High' }
  ],
  revert: [
    { key: GAMES_PROFILE, name: 'GPU Priority', defaultData: 8 },
    { key: GAMES_PROFILE, name: 'Priority', defaultData: 2 },
    { key: GAMES_PROFILE, name: 'Scheduling Category', type: 'REG_SZ', defaultData: 'Medium' },
    { key: GAMES_PROFILE, name: 'SFIO Priority', type: 'REG_SZ', defaultData: 'Normal' }
  ]
});
