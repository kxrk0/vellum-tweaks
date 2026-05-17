import { registryToggle } from '../helpers';

const GAME_CONFIG_STORE_HKCU = 'HKCU\\System\\GameConfigStore';
const GAMEDVR_HKCU = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\GameDVR';
const POLICIES_GAMEDVR =
  'HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows\\GameDVR';
const GAMEBAR_HKCU = 'HKCU\\Software\\Microsoft\\GameBar';

/**
 * Comprehensive Game DVR / Xbox capture / Auto-Game-Mode kill.
 *
 * The existing `gaming.disable-gamebar` tweak only flips the visible
 * GameBar UI off. This one digs deeper and turns off every layer of the
 * Xbox capture pipeline that wakes up periodically and steals frame-time:
 *
 *   - GameDVR_Enabled / FSEBehaviorMode (per-user)
 *   - AppCaptureEnabled / AudioCaptureEnabled (UWP capture broker)
 *   - HistoricalCaptureEnabled (background "highlights" capture)
 *   - AutoGameModeEnabled (auto-detect-game policy)
 *   - GameDVR group policy (machine-wide kill switch)
 *
 * Combined with `gaming.disable-gamebar`, this wipes Xbox's foothold on
 * the foreground process. Notable side effect: Win+G stops working.
 */
export const gameDvrComprehensiveOffTweak = registryToggle({
  id: 'gaming.game-dvr-comprehensive-off',
  category: 'gaming',
  name: 'Game DVR + Xbox capture kapat',
  description:
    'GameDVR, AppCapture, AudioCapture, HistoricalCapture ve AutoGameMode katmanlarının hepsi kapatılır. Win+G çalışmaz olur; karşılığında Xbox capture broker arka planda uyanmıyor.',
  risk: 'safe',
  reversible: true,
  requiresRestart: false,
  applied: [
    { key: GAME_CONFIG_STORE_HKCU, name: 'GameDVR_Enabled', type: 'REG_DWORD', data: 0 },
    { key: GAME_CONFIG_STORE_HKCU, name: 'GameDVR_FSEBehaviorMode', type: 'REG_DWORD', data: 2 },
    { key: GAME_CONFIG_STORE_HKCU, name: 'GameDVR_HonorUserFSEBehaviorMode', type: 'REG_DWORD', data: 1 },
    { key: GAMEDVR_HKCU, name: 'AppCaptureEnabled', type: 'REG_DWORD', data: 0 },
    { key: GAMEDVR_HKCU, name: 'AudioCaptureEnabled', type: 'REG_DWORD', data: 0 },
    { key: GAMEDVR_HKCU, name: 'HistoricalCaptureEnabled', type: 'REG_DWORD', data: 0 },
    { key: POLICIES_GAMEDVR, name: 'AllowGameDVR', type: 'REG_DWORD', data: 0 },
    { key: GAMEBAR_HKCU, name: 'AutoGameModeEnabled', type: 'REG_DWORD', data: 0 },
    { key: GAMEBAR_HKCU, name: 'ShowStartupPanel', type: 'REG_DWORD', data: 0 }
  ],
  revert: [
    { key: GAME_CONFIG_STORE_HKCU, name: 'GameDVR_Enabled', type: 'REG_DWORD', defaultData: 1 },
    { key: GAME_CONFIG_STORE_HKCU, name: 'GameDVR_FSEBehaviorMode', remove: true },
    { key: GAME_CONFIG_STORE_HKCU, name: 'GameDVR_HonorUserFSEBehaviorMode', remove: true },
    { key: GAMEDVR_HKCU, name: 'AppCaptureEnabled', type: 'REG_DWORD', defaultData: 1 },
    { key: GAMEDVR_HKCU, name: 'AudioCaptureEnabled', type: 'REG_DWORD', defaultData: 1 },
    { key: GAMEDVR_HKCU, name: 'HistoricalCaptureEnabled', type: 'REG_DWORD', defaultData: 1 },
    { key: POLICIES_GAMEDVR, name: 'AllowGameDVR', remove: true },
    { key: GAMEBAR_HKCU, name: 'AutoGameModeEnabled', type: 'REG_DWORD', defaultData: 1 },
    { key: GAMEBAR_HKCU, name: 'ShowStartupPanel', remove: true }
  ]
});
