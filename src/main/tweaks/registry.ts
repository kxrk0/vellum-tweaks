import type { TweakImplementation } from './types';

import { nagleTweak } from './network/nagle';
import {
  networkThrottlingTweak,
  systemResponsivenessTweak,
  mmcssGamesTweak
} from './network/multimedia';
import { tcpStackTweak } from './network/tcp-stack';
import {
  mouseAccelTweak,
  hwSchTweak,
  gameBarTweak,
  fseTweak,
  dnsFlushTweak,
  ultimatePlanTweak
} from './network/misc';
import { dnsCloudflareTweak } from './network/dns-cloudflare';
import { disableIPv6Tweak } from './network/disable-ipv6';
import { nicInterruptModerationTweak } from './network/nic-interrupt-moderation';
import { nicFlowControlTweak } from './network/nic-flow-control';
import { tcpAutotuningDisableTweak } from './network/tcp-autotuning-disable';
import { disableLsoTweak } from './network/disable-lso';
import { disableEeeTweak } from './network/disable-eee';
import { qosReserveZeroTweak } from './network/qos-reserve-zero';
import { tcpEcnDisableTweak } from './network/tcp-ecn-disable';
import { disableRscTweak } from './network/disable-rsc';
import { disableNetbiosTweak } from './network/disable-netbios';

import { cpuPrioritySeparationTweak } from './gaming/cpu-priority';
import { timerResolutionTweak } from './gaming/timer-resolution';
import { powerThrottlingOffTweak } from './gaming/power-throttling';
import { tcpAckFrequencyTweak } from './gaming/tcp-ack';
import { foregroundLockTimeoutTweak } from './gaming/foreground-lock-timeout';
import { menuShowDelayTweak } from './gaming/menu-show-delay';
import { killTimeoutsTweak } from './gaming/kill-timeouts';
import { disableBgAppsTweak } from './gaming/disable-bg-apps';
import { dwmMmcssPriorityTweak } from './gaming/dwm-mmcss-priority';
import { mpoDisableTweak } from './gaming/mpo-disable';
import { fastStartupOffTweak } from './gaming/fast-startup-off';
import { disableTransparencyTweak } from './gaming/disable-transparency';
import { disableAnimationsTweak } from './gaming/disable-animations';
import { gameDvrComprehensiveOffTweak } from './gaming/game-dvr-comprehensive-off';
import { gpuPerfPreferenceHighTweak } from './gaming/gpu-perf-preference-high';
import { disableSnapAssistTweak } from './gaming/disable-snap-assist';
import { scheduledTasksCleanupTweak } from './gaming/scheduled-tasks-cleanup';

import {
  visualEffectsTweak,
  coreParkingTweak,
  sysmainTweak,
  deliveryOptimizationTweak,
  indexerLimitTweak
} from './system/performance';
import { pagefileFixedTweak } from './system/pagefile';
import { memoryCompressionTweak } from './system/memory-compression';
import { storageSenseTweak } from './system/storage-sense';
import { disableReservedStorageTweak } from './system/disable-reserved-storage';
import { timerResolutionStompFixTweak } from './system/timer-resolution-stomp-fix';
import { hypervisorLaunchtypeOffTweak } from './system/hypervisor-launchtype-off';
import { tcpCongestionCtcpTweak } from './network/tcp-congestion-ctcp';
import { dnsSmhnrOffTweak } from './network/dns-smhnr-off';
import { nicRxBuffersTweak } from './network/nic-rx-buffers';

import {
  telemetryTweak,
  advertisingIdTweak,
  activityHistoryTweak,
  suggestionsTweak,
  cortanaTweak
} from './privacy/telemetry';
import {
  edgeBackgroundTweak,
  oneDriveAutostartTweak
} from './privacy/edge-onedrive';
import { recallTweak } from './privacy/recall';
import { cloudClipboardTweak } from './privacy/cloud-clipboard';
import { nvidiaTelemetryTweak } from './privacy/nvidia-telemetry';

import { gpuPreferMaxPerfTweak } from './hardware/gpu-prefer-max-perf';
import { gpuMsiModeTweak } from './hardware/gpu-msi-mode';
import { gpuFrameLatencyTweak } from './hardware/gpu-frame-latency';
import { gpuDisableHdcpTweak } from './hardware/gpu-disable-hdcp';
import { cpuMinState100Tweak } from './hardware/cpu-min-state-100';
import { cpuDisableCStatesTweak } from './hardware/cpu-disable-c-states';
import { cpuThrottleDisableTweak } from './hardware/cpu-throttle-disable';
import { ramClearStandbyTweak } from './hardware/ram-clear-standby';
import { ramLargePagesTweak } from './hardware/ram-large-pages';
import { peripheralsMousePollTweak } from './hardware/peripherals-mouse-poll';
import { peripheralsKeyboardRepeatTweak } from './hardware/peripherals-keyboard-repeat';
import { storageDisableDefragTweak } from './hardware/storage-disable-defrag';
import { bootDisableDynamicTickTweak } from './hardware/boot-disable-dynamic-tick';
import { bootTscSyncEnhancedTweak } from './hardware/boot-tsc-sync-enhanced';
import { bootX2apicEnableTweak } from './hardware/boot-x2apic-enable';
import { bootDisablePlatformClockTweak } from './hardware/boot-disable-platform-clock';
import { usbPowerSavingOffTweak } from './hardware/usb-power-saving-off';
import { cpuMitigationsOffTweak } from './hardware/cpu-mitigations-off';
import { audioCommNoDuckTweak } from './hardware/audio-comm-no-duck';
import { gpuTdrTunableTweak } from './hardware/gpu-tdr-tunable';
import { gpuPcieAspmOffTweak } from './hardware/gpu-pcie-aspm-off';

/**
 * Metadata applied to each registered tweak at boot. This is the central
 * place where we attach per-page subcategory, hand-authored warning text,
 * and the `recommended` flag (used by the analyzer phase later).
 *
 * Hardware tweaks set their metadata inline in their own modules and don't
 * need entries here.
 */
const META: Record<
  string,
  { subcategory?: string; warning?: string; recommended?: boolean }
> = {
  // ─── Network ──────────────────────────────────────────────────────────
  'network.disable-throttling': { subcategory: 'tcp', recommended: true },
  'network.flush-dns': { subcategory: 'dns', recommended: true },
  'network.disable-ipv6': {
    subcategory: 'ipv6',
    recommended: false,
    warning: "IPv6 kapatınca bazı modern uygulamalar (örn. Microsoft Teams çağrıları) takılabilir. Sadece IPv4-only ağlarda dene."
  },
  'network.dns-cloudflare': { subcategory: 'dns', recommended: true },
  'network.nagle': { subcategory: 'tcp', recommended: true },
  'network.tcp-stack': {
    subcategory: 'tcp',
    recommended: true,
    warning: 'TCP yığını ayarları kurumsal VPN veya özel router yapılarıyla çakışabilir.'
  },
  // tcp-ack belongs to gaming category but is TCP subcategory there
  'gaming.tcp-ack-frequency': {
    subcategory: 'performance',
    recommended: true,
    warning: 'Yüksek bant-genişliğinde küçük throughput kaybı gözlenebilir.'
  },

  // ─── Gaming ───────────────────────────────────────────────────────────
  'gaming.mouse-accel': { subcategory: 'mouse', recommended: true },
  'gaming.hw-gpu-scheduling': {
    subcategory: 'core',
    recommended: true,
    warning: 'Yeniden başlatma gerektirir. Eski GPU sürücülerinde sorun çıkarabilir.'
  },
  'gaming.disable-gamebar': { subcategory: 'core', recommended: true },
  'gaming.fullscreen-optimizations': {
    subcategory: 'core',
    recommended: true,
    warning: 'Bazı modern oyunlar Windows kompozisyonuna güvenir; istisna durumda mikrostuttering oluşabilir.'
  },
  'gaming.system-responsiveness': { subcategory: 'core', recommended: true },
  'gaming.mmcss-games': { subcategory: 'core', recommended: true },
  'gaming.cpu-priority-separation': {
    subcategory: 'performance',
    recommended: true,
    warning: 'Arka plan görevlerini oyun lehine yavaşlatır. Render/encode çalıştırırken kapat.'
  },
  'gaming.timer-resolution': {
    subcategory: 'performance',
    recommended: true,
    warning: 'Yeniden başlatma gerektirir. Pil ömrünü kısaltabilir.'
  },
  'gaming.disable-power-throttling': {
    subcategory: 'performance',
    recommended: true,
    warning: 'Hibrit CPU\'larda P-core kullanımı artar — laptop pil ömrü düşer.'
  },
  'gaming.ultimate-performance-plan': {
    subcategory: 'power',
    recommended: false,
    warning: 'Disk hiç kapanmaz; CPU agresif boost yapar. Laptop kullanıcıları kaçınmalı.'
  },

  // ─── System ───────────────────────────────────────────────────────────
  'system.visual-effects-perf': { subcategory: 'visual', recommended: true },
  'system.disable-core-parking': {
    subcategory: 'performance',
    recommended: true,
    warning: 'Core parking kapanınca idle güç tüketimi yükselir. Sadece masaüstü için.'
  },
  'system.pagefile-fixed': {
    subcategory: 'memory',
    recommended: false,
    warning: 'Sabit pagefile boyutu yanlış ayarlanırsa "out of memory" hatalarına neden olabilir.'
  },
  'system.disable-sysmain': {
    subcategory: 'performance',
    recommended: false,
    warning: 'SuperFetch/SysMain ön-yüklemeyi kapatır. SSD\'lerde fark az; HDD\'lerde uygulama açılış süresi uzayabilir.'
  },
  'system.delivery-optimization': { subcategory: 'storage', recommended: true },
  'system.indexer-limit': {
    subcategory: 'indexing',
    recommended: true,
    warning: 'Windows Search hızı düşer.'
  },
  'system.memory-compression': {
    subcategory: 'memory',
    recommended: false,
    warning: 'Memory compression kapatmak çok RAM\'li sistemlerde fark yaratır; düşük RAM\'li sistemlerde swapping artar.'
  },
  'system.storage-sense': { subcategory: 'storage', recommended: true },

  // ─── Privacy ──────────────────────────────────────────────────────────
  'privacy.telemetry': { subcategory: 'telemetry', recommended: true },
  'privacy.advertising-id': { subcategory: 'tracking', recommended: true },
  'privacy.activity-history': { subcategory: 'tracking', recommended: true },
  'privacy.suggestions': { subcategory: 'tracking', recommended: true },
  'privacy.cortana': { subcategory: 'ai', recommended: true },
  'privacy.edge-background': { subcategory: 'apps', recommended: true },
  'privacy.onedrive-autostart': { subcategory: 'apps', recommended: true },
  'privacy.recall': {
    subcategory: 'ai',
    recommended: true,
    warning: 'Recall özelliği bu PC\'de zaten yoksa apply işlemi no-op olabilir.'
  },
  'privacy.cloud-clipboard': { subcategory: 'ai', recommended: true },
  'privacy.nvidia-telemetry': { subcategory: 'telemetry', recommended: true },

  // ─── Hardware ─────────────────────────────────────────────────────────
  'hardware.gpu-prefer-max-perf': { subcategory: 'gpu', recommended: true },
  'hardware.gpu-msi-mode': {
    subcategory: 'gpu',
    recommended: false,
    warning:
      "Yanlış PCI device key'inde black-screen riski. Yeniden başlatma sonrası fark eder; sorun çıkarsa Safe Mode'dan kayıt değerini sil."
  },
  'hardware.gpu-frame-latency': { subcategory: 'gpu', recommended: true },
  'hardware.gpu-prerender-limit': {
    subcategory: 'gpu',
    recommended: true,
    warning: 'GPU saturasyonunda küçük throughput kaybı görülebilir.'
  },
  'hardware.cpu-min-state-100': {
    subcategory: 'cpu',
    recommended: false,
    warning: "AC modunda CPU sürekli boost saatte. Idle güç + ısı belirgin artar. Laptop'ta önerilmez."
  },
  'hardware.cpu-disable-c-states': {
    subcategory: 'cpu',
    recommended: false,
    warning: 'C-state idle promosyonu kapanır. Sadece sabit masaüstü, iyi soğutmalı sistemler için.'
  },
  'hardware.cpu-disable-paging-executive': {
    subcategory: 'cpu',
    recommended: true,
    warning: 'Yeniden başlatma gerektirir. <8GB RAM\'de açma — kernel paging\'e bağlı kalır.'
  },
  'hardware.ram-clear-standby': { subcategory: 'ram', recommended: false },
  'hardware.ram-page-combining-off': {
    subcategory: 'ram',
    recommended: false,
    warning:
      'Yeniden başlatma gerektirir. Düşük RAM\'li sistemlerde toplam bellek kullanımı artar.'
  },
  'hardware.peripherals-mouse-poll': { subcategory: 'peripherals', recommended: true },
  'hardware.peripherals-keyboard-repeat': { subcategory: 'peripherals', recommended: true },
  'hardware.storage-disable-defrag': {
    subcategory: 'storage',
    recommended: true,
    warning: 'HDD kullanıyorsan açma — manuel defrag yine yapılabilir ama otomatik bakım kapanır.'
  },
  'hardware.audio-comm-no-duck': { subcategory: 'audio', recommended: true },
  'hardware.gpu-tdr-tunable': {
    subcategory: 'gpu',
    recommended: false,
    warning:
      'Sürücü gerçekten asılırsa kurtarma 2s yerine 10s sürer. Path-tracing/ML compute yapmıyorsan default kalsın.'
  },
  'hardware.gpu-pcie-aspm-off': { subcategory: 'gpu', recommended: true },

  // ─── Phase Z — Research-driven latency / jitter tweaks ────────────────
  'system.timer-resolution-stomp-fix': {
    subcategory: 'performance',
    recommended: true,
    warning: 'Yeniden başlatma gerekir. Win10 v2004+ / Win11 24H2\'nin sessizce kırdığı timer davranışını geri yükler — eski Windows\'larda no-op.'
  },
  'system.hypervisor-launchtype-off': {
    subcategory: 'performance',
    recommended: false,
    warning: 'VBS/HVCI/Memory Integrity kapanır. Hyper-V VM, Credential Guard, Windows Sandbox kullanıyorsan AÇMA. Restart gerek.'
  },
  'network.tcp-congestion-ctcp': { subcategory: 'tcp', recommended: true },
  'network.dns-smhnr-off': { subcategory: 'dns', recommended: true },
  'network.nic-rx-buffers': {
    subcategory: 'nic',
    recommended: true,
    warning: 'Driver "Receive Buffers" / "Transmit Buffers" advanced property\'lerini açmıyorsa no-op olur (apply başarılıysa belirtir).'
  },

  // ─── Phase T — Gaming (input lag fix) ────────────────────────────────
  'gaming.foreground-lock-timeout': { subcategory: 'input', recommended: true },
  'gaming.menu-show-delay': { subcategory: 'input', recommended: true },
  'gaming.kill-timeouts': {
    subcategory: 'input',
    recommended: true,
    warning: 'Hung uygulamaları daha hızlı öldürür. Save dialog\'una geç tepki veren editörlerde veri kaybı riski.'
  },
  'gaming.disable-bg-apps': {
    subcategory: 'core',
    recommended: true,
    warning: 'Mail/Calendar/Slack gibi UWP uygulamalarının arka plan bildirimleri durur.'
  },
  'gaming.dwm-mmcss-priority': {
    subcategory: 'input',
    recommended: true,
    warning: 'Yeniden başlatma gerektirir. Çok yoğun GPU yüklü senaryoda diğer compositor task\'leri biraz yavaşlayabilir.'
  },

  // ─── Phase T — Network (latency / ping fix) ──────────────────────────
  'network.nic-interrupt-moderation': {
    subcategory: 'nic',
    recommended: true,
    warning: 'CPU ISR yükü artar. Çok düşük güçlü mini-PC veya laptop\'ta CPU %1-2 yükselebilir.'
  },
  'network.nic-flow-control': { subcategory: 'nic', recommended: true },
  'network.tcp-autotuning-disable': {
    subcategory: 'tcp',
    recommended: false,
    warning: 'Yüksek-RTT bağlantılarda (uzak sunucu, VPN) throughput düşer. LAN\'a yakın oyun için ideal.'
  },
  'network.disable-lso': {
    subcategory: 'nic',
    recommended: true,
    warning: 'Saf throughput senaryolarında (büyük dosya transferi) CPU yükü hafif artar.'
  },
  'network.disable-eee': { subcategory: 'nic', recommended: true },
  'network.qos-reserve-zero': { subcategory: 'tcp', recommended: true },
  'network.tcp-ecn-disable': { subcategory: 'tcp', recommended: true },
  'network.disable-rsc': {
    subcategory: 'nic',
    recommended: true,
    warning: 'Throughput odaklı server-to-server testlerde CPU kullanımı yükselir; oyun için fark etmez.'
  },

  // ─── Phase T — Hardware (boot-level + USB) ───────────────────────────
  'hardware.boot-disable-dynamic-tick': {
    subcategory: 'boot',
    recommended: false,
    warning: 'Yeniden başlatma gerektirir. Laptop\'ta pil ömrü kısalır — fixed-cadence timer = daha çok wake.'
  },
  'hardware.boot-tsc-sync-enhanced': {
    subcategory: 'boot',
    recommended: true,
    warning: 'Yeniden başlatma gerektirir. Çok eski (pre-Nehalem) çift-soketli sunucularda boot etmeyi engelleyebilir.'
  },
  'hardware.boot-x2apic-enable': {
    subcategory: 'boot',
    recommended: true,
    warning: 'Yeniden başlatma gerektirir. CPU x2APIC desteklemiyorsa firmware policy reddeder — no-op.'
  },
  'hardware.boot-disable-platform-clock': {
    subcategory: 'boot',
    recommended: true,
    warning: 'Yeniden başlatma gerektirir. Çok eski sistemlerde TSC invariant değilse boot sorunlarına yol açabilir.'
  },
  'hardware.usb-power-saving-off': {
    subcategory: 'peripherals',
    recommended: true,
    warning: 'USB cihazları idle\'ken bile güç çeker — masaüstü için sorunsuz, laptop\'ta pilden ~%2 ek tüketim.'
  },

  // ─── Phase U — DWM/UI input lag + advanced ──────────────────────────
  'gaming.mpo-disable': {
    subcategory: 'core',
    recommended: true,
    warning: 'HDR oyunlarda HDR yolu MPO\'ya bağımlı olabilir — HDR sorunu yaşarsan kapat.'
  },
  'gaming.fast-startup-off': {
    subcategory: 'core',
    recommended: true,
    warning: 'Boot süresi ~5s uzar. Power button → desktop akışı yavaşlar; karşılığında driver state birikmez.'
  },
  'gaming.disable-transparency': { subcategory: 'input', recommended: true },
  'gaming.disable-animations': { subcategory: 'input', recommended: true },
  'hardware.cpu-mitigations-off': {
    subcategory: 'cpu',
    recommended: false,
    warning:
      'GÜVENLİK: Spectre v2 + Meltdown + MDS yan-kanal koruması kapanır. Kötü amaçlı JS / sürücü / USB belleği okuyabilir hale gelir. Sadece tek-kullanıcılı, güvenli ortam için.'
  },
  'network.disable-netbios': {
    subcategory: 'nic',
    recommended: true,
    warning: 'Eski NetBIOS isim çözümlemesi (legacy paylaşımlar) çalışmaz. Modern SMB/DNS akışı sorunsuz devam eder.'
  },

  // ─── Phase X — Game DVR / GPU prefs / UX latency / DISM ─────────────
  'gaming.game-dvr-comprehensive-off': {
    subcategory: 'core',
    recommended: true,
    warning: 'Win+G hotkey ve Xbox capture/recording özellikleri çalışmaz olur.'
  },
  'gaming.gpu-perf-preference-high': {
    subcategory: 'performance',
    recommended: true,
    warning: 'Hybrid laptop: pil ömrü hafif düşer çünkü uygulamalar varsayılan olarak dGPU\'ya pinleniyor.'
  },
  'gaming.disable-snap-assist': { subcategory: 'input', recommended: true },
  'gaming.scheduled-tasks-cleanup': {
    subcategory: 'performance',
    recommended: true,
    warning: 'Customer Experience telemetry görevleri kapanır. Compatibility Appraiser sonraki feature update\'te takılırsa manuel etkinleştir.'
  },
  'system.disable-reserved-storage': {
    subcategory: 'storage',
    recommended: true,
    warning: 'Feature update sırasında staged dosya yoksa kapatılabilir. Açıkken ~7-10 GB rezervasyon var.'
  }
};

const RAW: TweakImplementation[] = [
  // network
  nagleTweak,
  networkThrottlingTweak,
  systemResponsivenessTweak,
  mmcssGamesTweak,
  tcpStackTweak,
  mouseAccelTweak,
  hwSchTweak,
  gameBarTweak,
  fseTweak,
  dnsFlushTweak,
  ultimatePlanTweak,
  dnsCloudflareTweak,
  disableIPv6Tweak,
  // gaming (FPS-focused)
  cpuPrioritySeparationTweak,
  timerResolutionTweak,
  powerThrottlingOffTweak,
  tcpAckFrequencyTweak,
  // system
  visualEffectsTweak,
  coreParkingTweak,
  pagefileFixedTweak,
  sysmainTweak,
  deliveryOptimizationTweak,
  indexerLimitTweak,
  memoryCompressionTweak,
  storageSenseTweak,
  // privacy
  telemetryTweak,
  advertisingIdTweak,
  activityHistoryTweak,
  suggestionsTweak,
  cortanaTweak,
  edgeBackgroundTweak,
  oneDriveAutostartTweak,
  recallTweak,
  cloudClipboardTweak,
  nvidiaTelemetryTweak,
  // hardware (S.1 — 12 tweaks)
  gpuPreferMaxPerfTweak,
  gpuMsiModeTweak,
  gpuFrameLatencyTweak,
  gpuDisableHdcpTweak,
  cpuMinState100Tweak,
  cpuDisableCStatesTweak,
  cpuThrottleDisableTweak,
  ramClearStandbyTweak,
  ramLargePagesTweak,
  peripheralsMousePollTweak,
  peripheralsKeyboardRepeatTweak,
  storageDisableDefragTweak,
  // hardware/audio — only the safe-for-audio-quality tweak ships here.
  // Earlier builds also exposed "Tüm enhancement'lar kapalı" and "DRM
  // korumalı pipeline kapalı" but those degraded audio fidelity (loss
  // of bass boost / virtual surround / Netflix HD audio), so they were
  // pulled in v0.22.2.
  audioCommNoDuckTweak,
  // hardware/gpu (Phase Y — vendor-aware GPU system tweaks)
  gpuTdrTunableTweak,
  gpuPcieAspmOffTweak,
  // Phase Z — research-driven latency tweaks
  timerResolutionStompFixTweak,
  hypervisorLaunchtypeOffTweak,
  tcpCongestionCtcpTweak,
  dnsSmhnrOffTweak,
  nicRxBuffersTweak,
  // Phase T — input lag / FPS / latency (gaming)
  foregroundLockTimeoutTweak,
  menuShowDelayTweak,
  killTimeoutsTweak,
  disableBgAppsTweak,
  dwmMmcssPriorityTweak,
  // Phase T — network latency
  nicInterruptModerationTweak,
  nicFlowControlTweak,
  tcpAutotuningDisableTweak,
  disableLsoTweak,
  disableEeeTweak,
  qosReserveZeroTweak,
  tcpEcnDisableTweak,
  disableRscTweak,
  // Phase T — boot-level + USB power
  bootDisableDynamicTickTweak,
  bootTscSyncEnhancedTweak,
  bootX2apicEnableTweak,
  bootDisablePlatformClockTweak,
  usbPowerSavingOffTweak,
  // Phase U — DWM/UI input lag + advanced
  mpoDisableTweak,
  fastStartupOffTweak,
  disableTransparencyTweak,
  disableAnimationsTweak,
  cpuMitigationsOffTweak,
  disableNetbiosTweak,
  // Phase X — Game DVR / GPU prefs / UX latency / DISM
  gameDvrComprehensiveOffTweak,
  gpuPerfPreferenceHighTweak,
  disableSnapAssistTweak,
  scheduledTasksCleanupTweak,
  disableReservedStorageTweak
];

const ALL: TweakImplementation[] = RAW.map((t) => {
  const meta = META[t.id];
  if (!meta) return t;
  return {
    ...t,
    subcategory: meta.subcategory ?? t.subcategory,
    warning: meta.warning ?? t.warning,
    recommended: meta.recommended ?? t.recommended
  };
});

const byId = new Map<string, TweakImplementation>(ALL.map((t) => [t.id, t]));

export function allTweaks(): TweakImplementation[] {
  return ALL.slice();
}

export function getTweak(id: string): TweakImplementation | undefined {
  return byId.get(id);
}
