import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { ProfileBuiltIn } from '@shared/types';

/**
 * Built-in profile presets. Each is a fixed list of tweak IDs the user can
 * apply with one click. IDs must match those registered in
 * `src/main/tweaks/registry.ts`.
 */
const BUILTINS: ProfileBuiltIn[] = [
  {
    id: 'gaming-mode',
    name: 'Oyun Modu',
    description:
      'Düşük gecikme öncelikli set: Nagle off, MMCSS Games, HwSchMode, Ultimate Performance, Game Bar/DVR off, FSE off, mouse 1:1.',
    tweakIds: [
      'network.disable-nagle',
      'network.disable-throttling',
      'gaming.system-responsiveness',
      'gaming.mmcss-games',
      'gaming.mouse-accel',
      'gaming.hw-gpu-scheduling',
      'gaming.disable-gamebar',
      'gaming.fullscreen-optimizations',
      'gaming.ultimate-performance-plan'
    ]
  },
  {
    id: 'productivity',
    name: 'Verimlilik',
    description:
      'Sade çalışma ortamı: bildirim/öneri gürültüsü kapalı, görsel efektler optimal, indeksleyici sınırlı, Storage Sense kapalı.',
    tweakIds: [
      'privacy.disable-suggestions',
      'privacy.disable-activity-history',
      'system.visual-effects-best-perf',
      'system.limit-indexer',
      'system.disable-storage-sense',
      'privacy.disable-cloud-clipboard'
    ]
  },
  {
    id: 'privacy-max',
    name: 'Maksimum Gizlilik',
    description:
      'Tüm Microsoft telemetri ve AI özellikleri kapalı: Recall, telemetry, ad ID, activity history, Cortana, cloud clipboard, NVIDIA telemetry.',
    tweakIds: [
      'privacy.disable-telemetry',
      'privacy.disable-ad-id',
      'privacy.disable-activity-history',
      'privacy.disable-suggestions',
      'privacy.disable-cortana-web',
      'privacy.edge-background',
      'privacy.disable-onedrive-autostart',
      'privacy.disable-recall',
      'privacy.disable-cloud-clipboard',
      'privacy.disable-nvidia-telemetry'
    ]
  },
  {
    id: 'safe-light',
    name: 'Hafif (Sadece Güvenli)',
    description:
      'Donanıma dokunmadan sadece UI/network düzeyinde güvenli optimizasyonlar.',
    tweakIds: [
      'network.disable-nagle',
      'network.disable-throttling',
      'gaming.system-responsiveness',
      'gaming.mmcss-games',
      'gaming.disable-gamebar',
      'gaming.mouse-accel',
      'system.disable-delivery-optimization',
      'privacy.disable-ad-id',
      'privacy.disable-suggestions',
      'privacy.disable-activity-history'
    ]
  }
];

export function registerProfileHandlers(): void {
  ipcMain.handle(IPC.Profiles.ListBuiltIn, (): ProfileBuiltIn[] => BUILTINS);
}
