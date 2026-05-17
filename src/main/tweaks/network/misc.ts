import { registryToggle } from '../helpers';
import { runPowerShell } from '../../core/powershell';
import type { TweakImplementation } from '../types';

const MOUSE = 'HKCU\\Control Panel\\Mouse';
const GRAPHICS = 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\GraphicsDrivers';
const GAME_CONFIG = 'HKCU\\Software\\Microsoft\\GameBar';
const GAME_DVR = 'HKCU\\System\\GameConfigStore';

export const mouseAccelTweak = registryToggle({
  id: 'gaming.mouse-accel',
  category: 'gaming',
  name: 'Fare ivmelenmesini kapat (1:1 hareket)',
  description:
    "İmleci 1:1 hareket ettirmek için 'Enhance Pointer Precision' kapatılır. FPS oyunlarında nişan tutarlılığı için önerilir.",
  risk: 'safe',
  reversible: true,
  requiresRestart: false,
  reference: 'https://learn.microsoft.com/windows/win32/api/winuser/nf-winuser-systemparametersinfoa',
  applied: [
    { key: MOUSE, name: 'MouseSpeed', type: 'REG_SZ', data: '0' },
    { key: MOUSE, name: 'MouseThreshold1', type: 'REG_SZ', data: '0' },
    { key: MOUSE, name: 'MouseThreshold2', type: 'REG_SZ', data: '0' }
  ],
  revert: [
    { key: MOUSE, name: 'MouseSpeed', type: 'REG_SZ', defaultData: '1' },
    { key: MOUSE, name: 'MouseThreshold1', type: 'REG_SZ', defaultData: '6' },
    { key: MOUSE, name: 'MouseThreshold2', type: 'REG_SZ', defaultData: '10' }
  ]
});

export const hwSchTweak = registryToggle({
  id: 'gaming.hw-gpu-scheduling',
  category: 'gaming',
  name: 'Donanım hızlandırmalı GPU planlaması',
  description:
    "HwSchMode=2 GPU'nun kendi zamanlayıcısını kullanmasına izin verir; modern GPU'larda gecikmeyi azaltır.",
  risk: 'moderate',
  reversible: true,
  requiresRestart: true,
  reference: 'https://learn.microsoft.com/windows-hardware/drivers/display/hardware-accelerated-gpu-scheduling',
  applied: [{ key: GRAPHICS, name: 'HwSchMode', type: 'REG_DWORD', data: 2 }],
  revert: [{ key: GRAPHICS, name: 'HwSchMode', defaultData: 1 }]
});

export const gameBarTweak = registryToggle({
  id: 'gaming.disable-gamebar',
  category: 'gaming',
  name: 'Game Bar / Game DVR kapat',
  description:
    'Game Bar overlay ve DVR arka plan kayıtları kapatılır. Pencereli/tam ekran oyunlarda fps tutarlılığını artırır.',
  risk: 'safe',
  reversible: true,
  requiresRestart: false,
  applied: [
    { key: GAME_CONFIG, name: 'AutoGameModeEnabled', type: 'REG_DWORD', data: 0 },
    { key: GAME_CONFIG, name: 'GamePanelStartupTipIndex', type: 'REG_DWORD', data: 3 },
    { key: GAME_CONFIG, name: 'ShowStartupPanel', type: 'REG_DWORD', data: 0 },
    { key: GAME_CONFIG, name: 'UseNexusForGameBarEnabled', type: 'REG_DWORD', data: 0 },
    { key: GAME_DVR, name: 'GameDVR_Enabled', type: 'REG_DWORD', data: 0 }
  ],
  revert: [
    { key: GAME_CONFIG, name: 'AutoGameModeEnabled', defaultData: 1 },
    { key: GAME_CONFIG, name: 'ShowStartupPanel', defaultData: 1 },
    { key: GAME_CONFIG, name: 'UseNexusForGameBarEnabled', defaultData: 1 },
    { key: GAME_DVR, name: 'GameDVR_Enabled', defaultData: 1 }
  ]
});

export const fseTweak = registryToggle({
  id: 'gaming.fullscreen-optimizations',
  category: 'gaming',
  name: 'Tam ekran optimizasyonlarını kapat',
  description:
    'GameDVR_FSEBehaviorMode=2 tam ekran oyunlarda kompozisyonu devre dışı bırakır; bazı oyunlarda gecikmeyi azaltır.',
  risk: 'moderate',
  reversible: true,
  requiresRestart: false,
  applied: [
    { key: GAME_DVR, name: 'GameDVR_FSEBehaviorMode', type: 'REG_DWORD', data: 2 },
    { key: GAME_DVR, name: 'GameDVR_HonorUserFSEBehaviorMode', type: 'REG_DWORD', data: 1 },
    { key: GAME_DVR, name: 'GameDVR_DXGIHonorFSEWindowsCompatible', type: 'REG_DWORD', data: 1 }
  ],
  revert: [
    { key: GAME_DVR, name: 'GameDVR_FSEBehaviorMode', defaultData: 0 },
    { key: GAME_DVR, name: 'GameDVR_HonorUserFSEBehaviorMode', defaultData: 0 },
    { key: GAME_DVR, name: 'GameDVR_DXGIHonorFSEWindowsCompatible', defaultData: 0 }
  ]
});

// One-shot, but modeled as a tweak so it appears in the list. apply==flush; revert==no-op.
export const dnsFlushTweak: TweakImplementation = {
  id: 'network.flush-dns',
  category: 'network',
  name: 'DNS önbelleğini temizle',
  description: 'ipconfig /flushdns — eski DNS girdileri temizlenir.',
  risk: 'safe',
  reversible: false,
  requiresRestart: false,
  apply: async () => {
    const r = await runPowerShell('ipconfig /flushdns', { timeoutMs: 10_000 });
    return r.ok
      ? { ok: true, message: 'DNS önbelleği temizlendi' }
      : { ok: false, message: 'flushdns başarısız', details: r.stderr || r.stdout };
  },
  revert: async () => ({ ok: true, message: 'Bu işlem geri alınamaz (zaten geçici).' }),
  check: async () => false
};

// Ultimate Performance plan via PowerShell.
export const ultimatePlanTweak: TweakImplementation = {
  id: 'gaming.ultimate-performance-plan',
  category: 'gaming',
  name: 'Ultimate Performance güç planı',
  description:
    'Gizli "Ultimate Performance" planını oluşturur ve etkinleştirir. CPU agresif boost, kapanan disk yok.',
  risk: 'moderate',
  reversible: true,
  requiresRestart: false,
  reference: 'https://learn.microsoft.com/windows-hardware/customize/desktop/customize-power-slider',
  apply: async () => {
    const ps = `
      $existing = powercfg /list | Select-String 'Ultimate Performance'
      if (-not $existing) {
        powercfg -duplicatescheme e9a42b02-d5df-448d-aa00-03f14749eb61 | Out-Null
      }
      $g = (powercfg /list | Select-String 'Ultimate Performance' | ForEach-Object { ($_ -split '\\s+')[3] } | Select-Object -First 1)
      if ($g) { powercfg /setactive $g; 'OK' } else { 'NOT_FOUND' }
    `;
    const r = await runPowerShell(ps, { timeoutMs: 20_000 });
    if (!r.ok || !r.stdout.includes('OK')) {
      return { ok: false, message: 'Plan etkinleştirilemedi', details: r.stdout || r.stderr };
    }
    return { ok: true, message: 'Ultimate Performance etkin' };
  },
  revert: async () => {
    const ps = `
      $balanced = '381b4222-f694-41f0-9685-ff5bb260df2e'
      powercfg /setactive $balanced
      'OK'
    `;
    const r = await runPowerShell(ps, { timeoutMs: 10_000 });
    return r.ok
      ? { ok: true, message: 'Dengeli plana geçildi' }
      : { ok: false, message: 'Plan değiştirilemedi', details: r.stderr };
  },
  check: async () => {
    const r = await runPowerShell('powercfg /getactivescheme', { timeoutMs: 10_000 });
    return r.ok && /Ultimate Performance/i.test(r.stdout);
  }
};
