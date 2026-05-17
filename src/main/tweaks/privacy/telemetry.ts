import { registryToggle } from '../helpers';

const DATA_COLLECTION = 'HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows\\DataCollection';
const ADVERTISING_ID =
  'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\AdvertisingInfo';
const ACTIVITY_HISTORY = 'HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows\\System';
const CONTENT_DELIVERY =
  'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager';
const SEARCH_USER = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Search';
const EXPLORER_ADS = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced';

// Reference: https://learn.microsoft.com/windows/privacy/configure-windows-diagnostic-data-in-your-organization
export const telemetryTweak = registryToggle({
  id: 'privacy.disable-telemetry',
  category: 'privacy',
  name: 'Telemetri (AllowTelemetry=0)',
  description:
    "Microsoft'a tanılama verisi gönderimini en düşük seviyeye çeker. Önemli güvenlik telemetrisi etkilenebilir.",
  risk: 'moderate',
  reversible: true,
  requiresRestart: false,
  reference: 'https://learn.microsoft.com/windows/privacy/configure-windows-diagnostic-data-in-your-organization',
  applied: [{ key: DATA_COLLECTION, name: 'AllowTelemetry', type: 'REG_DWORD', data: 0 }],
  revert: [{ key: DATA_COLLECTION, name: 'AllowTelemetry', defaultData: 1 }]
});

export const advertisingIdTweak = registryToggle({
  id: 'privacy.disable-ad-id',
  category: 'privacy',
  name: 'Reklam kimliği (Advertising ID) kapat',
  description:
    'Uygulamaların kişisel reklam içeriği için kullandığı reklam kimliğini kapatır.',
  risk: 'safe',
  reversible: true,
  requiresRestart: false,
  applied: [{ key: ADVERTISING_ID, name: 'Enabled', type: 'REG_DWORD', data: 0 }],
  revert: [{ key: ADVERTISING_ID, name: 'Enabled', defaultData: 1 }]
});

export const activityHistoryTweak = registryToggle({
  id: 'privacy.disable-activity-history',
  category: 'privacy',
  name: 'Etkinlik geçmişi (Timeline) kapat',
  description:
    'PublishUserActivities=0 ve UploadUserActivities=0 — Windows Timeline / cihazlar arası etkinlik senkronu kapanır.',
  risk: 'safe',
  reversible: true,
  requiresRestart: false,
  applied: [
    { key: ACTIVITY_HISTORY, name: 'PublishUserActivities', type: 'REG_DWORD', data: 0 },
    { key: ACTIVITY_HISTORY, name: 'UploadUserActivities', type: 'REG_DWORD', data: 0 },
    { key: ACTIVITY_HISTORY, name: 'EnableActivityFeed', type: 'REG_DWORD', data: 0 }
  ],
  revert: [
    { key: ACTIVITY_HISTORY, name: 'PublishUserActivities', defaultData: 1 },
    { key: ACTIVITY_HISTORY, name: 'UploadUserActivities', defaultData: 1 },
    { key: ACTIVITY_HISTORY, name: 'EnableActivityFeed', defaultData: 1 }
  ]
});

export const suggestionsTweak = registryToggle({
  id: 'privacy.disable-suggestions',
  category: 'privacy',
  name: 'Önerilen içerikleri kapat',
  description:
    "Başlat, ayarlar ve kilit ekranındaki Microsoft önerileri/reklamları kapatılır.",
  risk: 'safe',
  reversible: true,
  requiresRestart: false,
  applied: [
    { key: CONTENT_DELIVERY, name: 'SubscribedContent-338388Enabled', type: 'REG_DWORD', data: 0 },
    { key: CONTENT_DELIVERY, name: 'SubscribedContent-338389Enabled', type: 'REG_DWORD', data: 0 },
    { key: CONTENT_DELIVERY, name: 'SubscribedContent-353694Enabled', type: 'REG_DWORD', data: 0 },
    { key: CONTENT_DELIVERY, name: 'SubscribedContent-353696Enabled', type: 'REG_DWORD', data: 0 },
    { key: CONTENT_DELIVERY, name: 'SilentInstalledAppsEnabled', type: 'REG_DWORD', data: 0 },
    { key: CONTENT_DELIVERY, name: 'OemPreInstalledAppsEnabled', type: 'REG_DWORD', data: 0 },
    { key: CONTENT_DELIVERY, name: 'PreInstalledAppsEnabled', type: 'REG_DWORD', data: 0 },
    { key: EXPLORER_ADS, name: 'ShowSyncProviderNotifications', type: 'REG_DWORD', data: 0 }
  ],
  revert: [
    { key: CONTENT_DELIVERY, name: 'SubscribedContent-338388Enabled', defaultData: 1 },
    { key: CONTENT_DELIVERY, name: 'SubscribedContent-338389Enabled', defaultData: 1 },
    { key: CONTENT_DELIVERY, name: 'SubscribedContent-353694Enabled', defaultData: 1 },
    { key: CONTENT_DELIVERY, name: 'SubscribedContent-353696Enabled', defaultData: 1 },
    { key: CONTENT_DELIVERY, name: 'SilentInstalledAppsEnabled', defaultData: 1 },
    { key: EXPLORER_ADS, name: 'ShowSyncProviderNotifications', defaultData: 1 }
  ]
});

export const cortanaTweak = registryToggle({
  id: 'privacy.disable-cortana-web',
  category: 'privacy',
  name: 'Cortana web aramasını kapat',
  description:
    "BingSearchEnabled=0, CortanaConsent=0 — başlat menüsündeki aramalar yalnızca yerel sonuçlar gösterir.",
  risk: 'safe',
  reversible: true,
  requiresRestart: false,
  applied: [
    { key: SEARCH_USER, name: 'BingSearchEnabled', type: 'REG_DWORD', data: 0 },
    { key: SEARCH_USER, name: 'CortanaConsent', type: 'REG_DWORD', data: 0 },
    { key: SEARCH_USER, name: 'AllowCloudSearch', type: 'REG_DWORD', data: 0 }
  ],
  revert: [
    { key: SEARCH_USER, name: 'BingSearchEnabled', defaultData: 1 },
    { key: SEARCH_USER, name: 'CortanaConsent', defaultData: 1 }
  ]
});
