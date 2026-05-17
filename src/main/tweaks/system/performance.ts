import { registryToggle } from '../helpers';
import { runPowerShell } from '../../core/powershell';
import { backupJson } from '../../core/backup';
import type { TweakImplementation } from '../types';

const VISUAL_FX = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\VisualEffects';
const PERSONALIZE_FX =
  'HKCU\\Control Panel\\Desktop\\WindowMetrics';
const POWER_PARK = 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Power\\PowerSettings\\54533251-82be-4824-96c1-47b60b740d00\\0cc5b647-c1df-4637-891a-dec35c318583';

export const visualEffectsTweak = registryToggle({
  id: 'system.visual-effects-best-perf',
  category: 'system',
  name: 'Görsel efektler: en iyi performans',
  description:
    'Animasyonlar, gölgeler, peek özellikleri kapatılır. Eski donanımda hissedilir hız kazandırır.',
  risk: 'safe',
  reversible: true,
  requiresRestart: false,
  applied: [
    { key: VISUAL_FX, name: 'VisualFXSetting', type: 'REG_DWORD', data: 2 },
    {
      key: 'HKCU\\Control Panel\\Desktop',
      name: 'UserPreferencesMask',
      type: 'REG_BINARY',
      data: '9012038010000000'
    },
    { key: PERSONALIZE_FX, name: 'MinAnimate', type: 'REG_SZ', data: '0' }
  ],
  revert: [
    { key: VISUAL_FX, name: 'VisualFXSetting', defaultData: 0 },
    { key: PERSONALIZE_FX, name: 'MinAnimate', type: 'REG_SZ', defaultData: '1' }
  ]
});

export const coreParkingTweak = registryToggle({
  id: 'system.disable-core-parking',
  category: 'system',
  name: 'Çekirdek park etmeyi kapat (ileri)',
  description:
    "ValueMax=0 işlemcinin çekirdekleri uyku haline almasını engeller. Düşük gecikme ister, fazladan ısı ve enerji tüketir.",
  risk: 'advanced',
  reversible: true,
  requiresRestart: true,
  reference: 'https://learn.microsoft.com/windows-hardware/customize/power-settings/processor-power-management-options',
  applied: [
    { key: POWER_PARK, name: 'ValueMax', type: 'REG_DWORD', data: 0 },
    { key: POWER_PARK, name: 'ValueMin', type: 'REG_DWORD', data: 0 }
  ],
  revert: [
    { key: POWER_PARK, name: 'ValueMax', defaultData: 100 },
    { key: POWER_PARK, name: 'ValueMin', defaultData: 0 }
  ]
});

export const sysmainTweak: TweakImplementation = {
  id: 'system.sysmain-toggle',
  category: 'system',
  name: 'SysMain (Superfetch) durumunu ayarla',
  description:
    "SSD kullanıcıları için kapatılması önerilir; HDD'de açık tutulmalıdır. Bu tweak servisi kapatıp Manual'e çeker.",
  risk: 'moderate',
  reversible: true,
  requiresRestart: false,
  apply: async () => {
    const before = await runPowerShell(
      "Get-Service SysMain | Select-Object -ExpandProperty StartType",
      { timeoutMs: 10_000 }
    );
    backupJson('system.sysmain-toggle', { previousStartType: before.stdout.trim() });
    const r = await runPowerShell('Stop-Service SysMain -ErrorAction SilentlyContinue; Set-Service SysMain -StartupType Disabled', { timeoutMs: 15_000 });
    return r.ok ? { ok: true, message: 'SysMain devre dışı' } : { ok: false, message: r.stderr };
  },
  revert: async () => {
    const r = await runPowerShell('Set-Service SysMain -StartupType Automatic; Start-Service SysMain -ErrorAction SilentlyContinue', { timeoutMs: 15_000 });
    return r.ok ? { ok: true, message: 'SysMain otomatik' } : { ok: false, message: r.stderr };
  },
  check: async () => {
    const r = await runPowerShell('Get-Service SysMain | Select-Object -ExpandProperty StartType', { timeoutMs: 10_000 });
    return r.ok && /Disabled/i.test(r.stdout);
  }
};

const DELIVERY_OPT = 'HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows\\DeliveryOptimization';

export const deliveryOptimizationTweak = registryToggle({
  id: 'system.disable-delivery-optimization',
  category: 'system',
  name: 'Windows Update P2P (Delivery Optimization) kapat',
  description:
    'DODownloadMode=0 — Windows güncellemelerinin diğer cihazlardan / diğer cihazlara dağıtımını engeller. Bant genişliğinizi korur.',
  risk: 'safe',
  reversible: true,
  requiresRestart: false,
  applied: [{ key: DELIVERY_OPT, name: 'DODownloadMode', type: 'REG_DWORD', data: 0 }],
  revert: [{ key: DELIVERY_OPT, name: 'DODownloadMode', defaultData: 1 }]
});

const SEARCH = 'HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows\\Windows Search';

export const indexerLimitTweak = registryToggle({
  id: 'system.limit-indexer',
  category: 'system',
  name: 'Arama indeksleyici kapsamını sınırla',
  description:
    "AllowSearchToUseLocation=0 ve PreventIndexingOutlook=1 ile arka plan indeksleme yükü azalır. Outlook indekslemesi devre dışı kalır.",
  risk: 'moderate',
  reversible: true,
  requiresRestart: false,
  applied: [
    { key: SEARCH, name: 'AllowSearchToUseLocation', type: 'REG_DWORD', data: 0 },
    { key: SEARCH, name: 'PreventIndexingOutlook', type: 'REG_DWORD', data: 1 }
  ],
  revert: [
    { key: SEARCH, name: 'AllowSearchToUseLocation', defaultData: 1 },
    { key: SEARCH, name: 'PreventIndexingOutlook', defaultData: 0 }
  ]
});
