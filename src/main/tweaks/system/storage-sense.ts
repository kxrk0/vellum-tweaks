import { registryToggle } from '../helpers';

const STORAGE_POLICY =
  'HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\StorageSense\\Parameters\\StoragePolicy';

// Reference: https://learn.microsoft.com/windows/client-management/storage-sense
export const storageSenseTweak = registryToggle({
  id: 'system.disable-storage-sense',
  category: 'system',
  name: 'Storage Sense otomatik temizliğini kapat',
  description:
    'Windows\'un periyodik olarak geçici dosya, eski indirilen, geri dönüşüm kutusu vb. otomatik temizliğini kapatır. Vellum\'un Temizlik bölümünü manuel kullanmayı tercih edenler için.',
  risk: 'safe',
  reversible: true,
  requiresRestart: false,
  applied: [{ key: STORAGE_POLICY, name: '01', type: 'REG_DWORD', data: 0 }],
  revert: [{ key: STORAGE_POLICY, name: '01', defaultData: 1 }]
});
