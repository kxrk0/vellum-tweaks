import { contextBridge, ipcRenderer } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type {
  AccountInfo,
  AppPackage,
  BenchmarkResult,
  BoostProgressEvent,
  DetectedGame,
  ElevationStatus,
  GameExitEvent,
  GamePrefs,
  GameProfile,
  LoginFlowEvent,
  ProfileBuiltIn,
  ServiceInfo,
  ServiceStartType,
  StartupItem,
  SystemInfo,
  SystemUsage,
  TweakResult,
  TweakWithStatus,
  UpdateInfoEvent
} from '@shared/types';

const api = {
  system: {
    getInfo: (): Promise<SystemInfo> => ipcRenderer.invoke(IPC.System.GetInfo),
    openLogFolder: (): Promise<void> => ipcRenderer.invoke(IPC.System.OpenLogFolder),
    createRestorePoint: (description: string): Promise<TweakResult> =>
      ipcRenderer.invoke(IPC.System.CreateRestorePoint, description),
    getUsage: (): Promise<SystemUsage> => ipcRenderer.invoke(IPC.System.GetUsage)
  },
  elevation: {
    getStatus: (): Promise<ElevationStatus> => ipcRenderer.invoke(IPC.Elevation.GetStatus),
    relaunchAsAdmin: (): Promise<void> => ipcRenderer.invoke(IPC.Elevation.RelaunchAsAdmin)
  },
  window: {
    minimize: (): Promise<void> => ipcRenderer.invoke(IPC.Window.Minimize),
    maximizeToggle: (): Promise<boolean> => ipcRenderer.invoke(IPC.Window.MaximizeToggle),
    close: (): Promise<void> => ipcRenderer.invoke(IPC.Window.Close),
    isMaximized: (): Promise<boolean> => ipcRenderer.invoke(IPC.Window.IsMaximized)
  },
  tweaks: {
    list: (): Promise<TweakWithStatus[]> => ipcRenderer.invoke(IPC.Tweaks.List),
    apply: (id: string): Promise<TweakResult> => ipcRenderer.invoke(IPC.Tweaks.Apply, id),
    revert: (id: string): Promise<TweakResult> => ipcRenderer.invoke(IPC.Tweaks.Revert, id),
    check: (id: string): Promise<boolean> => ipcRenderer.invoke(IPC.Tweaks.Check, id),
    revertAll: (): Promise<TweakResult> => ipcRenderer.invoke(IPC.Tweaks.RevertAll),
    openBackupFolder: (): Promise<void> => ipcRenderer.invoke(IPC.Tweaks.OpenBackupFolder)
  },
  services: {
    list: (): Promise<ServiceInfo[]> => ipcRenderer.invoke(IPC.Services.List),
    setStartType: (name: string, type: ServiceStartType): Promise<TweakResult> =>
      ipcRenderer.invoke(IPC.Services.SetStartType, name, type),
    applyRecommended: (): Promise<TweakResult> => ipcRenderer.invoke(IPC.Services.ApplyRecommended)
  },
  startup: {
    list: (): Promise<StartupItem[]> => ipcRenderer.invoke(IPC.Startup.List),
    setEnabled: (item: StartupItem, enabled: boolean): Promise<TweakResult> =>
      ipcRenderer.invoke(IPC.Startup.SetEnabled, item, enabled)
  },
  cleanup: {
    run: (
      id: string
    ): Promise<TweakResult & { bytesFreed?: number }> =>
      ipcRenderer.invoke(IPC.Cleanup.Run, id)
  },
  apps: {
    list: (): Promise<AppPackage[]> => ipcRenderer.invoke(IPC.Apps.List),
    remove: (name: string): Promise<TweakResult> => ipcRenderer.invoke(IPC.Apps.Remove, name)
  },
  profiles: {
    listBuiltIn: (): Promise<ProfileBuiltIn[]> =>
      ipcRenderer.invoke(IPC.Profiles.ListBuiltIn)
  },
  benchmark: {
    run: (): Promise<BenchmarkResult> => ipcRenderer.invoke(IPC.Benchmark.Run)
  },
  updates: {
    checkNow: (): Promise<void> => ipcRenderer.invoke(IPC.Updates.CheckNow),
    downloadNow: (): Promise<void> => ipcRenderer.invoke(IPC.Updates.DownloadNow),
    installNow: (): Promise<void> => ipcRenderer.invoke(IPC.Updates.InstallNow),
    onEvent: (cb: (e: UpdateInfoEvent) => void): (() => void) => {
      const listener = (_: unknown, payload: UpdateInfoEvent) => cb(payload);
      ipcRenderer.on(IPC.Updates.OnEvent, listener);
      return () => ipcRenderer.removeListener(IPC.Updates.OnEvent, listener);
    }
  },
  account: {
    getStatus: (): Promise<AccountInfo | null> =>
      ipcRenderer.invoke(IPC.Account.GetStatus),
    startLogin: (): Promise<{ state: string; manualCode: string }> =>
      ipcRenderer.invoke(IPC.Account.StartLogin),
    cancelLogin: (): Promise<void> => ipcRenderer.invoke(IPC.Account.CancelLogin),
    confirmLogin: (): Promise<{ ok: boolean; error?: string }> =>
      ipcRenderer.invoke(IPC.Account.ConfirmLogin),
    declineLogin: (): Promise<void> => ipcRenderer.invoke(IPC.Account.DeclineLogin),
    submitManualCode: (
      code: string
    ): Promise<{ ok: true } | { ok: false; error: string }> =>
      ipcRenderer.invoke(IPC.Account.SubmitManualCode, code),
    logout: (): Promise<void> => ipcRenderer.invoke(IPC.Account.Logout),
    onLoginEvent: (cb: (e: LoginFlowEvent) => void): (() => void) => {
      const listener = (_: unknown, payload: LoginFlowEvent) => cb(payload);
      ipcRenderer.on(IPC.Account.OnLoginEvent, listener);
      return () => ipcRenderer.removeListener(IPC.Account.OnLoginEvent, listener);
    },
    onStatusChange: (cb: (e: AccountInfo | null) => void): (() => void) => {
      const listener = (_: unknown, payload: AccountInfo | null) => cb(payload);
      ipcRenderer.on(IPC.Account.OnStatusChange, listener);
      return () => ipcRenderer.removeListener(IPC.Account.OnStatusChange, listener);
    }
  },
  games: {
    listProfiles: (): Promise<GameProfile[]> =>
      ipcRenderer.invoke(IPC.Games.ListProfiles),
    detect: (force?: boolean): Promise<DetectedGame[]> =>
      ipcRenderer.invoke(IPC.Games.Detect, force ?? false),
    addManual: (
      args: { profileId: string; executablePath: string }
    ): Promise<DetectedGame | { error: string }> =>
      ipcRenderer.invoke(IPC.Games.AddManual, args),
    removeManual: (profileId: string): Promise<boolean> =>
      ipcRenderer.invoke(IPC.Games.RemoveManual, profileId),
    boostAndPlay: (
      args: { profileId: string; sessionOnly: boolean }
    ): Promise<{ ok: boolean; error?: string }> =>
      ipcRenderer.invoke(IPC.Games.BoostAndPlay, args),
    cancelBoost: (): Promise<void> =>
      ipcRenderer.invoke(IPC.Games.CancelBoost),
    openExeDialog: (): Promise<string | null> =>
      ipcRenderer.invoke(IPC.Games.OpenExeDialog),
    openImageDialog: (): Promise<string | null> =>
      ipcRenderer.invoke(IPC.Games.OpenImageDialog),
    setCover: (
      args: { profileId: string; sourcePath: string }
    ): Promise<{ ok: true; path: string } | { ok: false; error: string }> =>
      ipcRenderer.invoke(IPC.Games.SetCover, args),
    removeCover: (profileId: string): Promise<boolean> =>
      ipcRenderer.invoke(IPC.Games.RemoveCover, profileId),
    listCovers: (): Promise<Record<string, string>> =>
      ipcRenderer.invoke(IPC.Games.ListCovers),
    listPrefs: (): Promise<Record<string, GamePrefs>> =>
      ipcRenderer.invoke(IPC.Games.ListPrefs),
    setTrueStretch: (
      args: { profileId: string; on: boolean }
    ): Promise<
      { ok: true; prefs: GamePrefs } | { ok: false; error: string }
    > => ipcRenderer.invoke(IPC.Games.SetTrueStretch, args),
    onBoostProgress: (cb: (e: BoostProgressEvent) => void): (() => void) => {
      const listener = (_: unknown, payload: BoostProgressEvent) => cb(payload);
      ipcRenderer.on(IPC.Games.OnBoostProgress, listener);
      return () => ipcRenderer.removeListener(IPC.Games.OnBoostProgress, listener);
    },
    onGameExit: (cb: (e: GameExitEvent) => void): (() => void) => {
      const listener = (_: unknown, payload: GameExitEvent) => cb(payload);
      ipcRenderer.on(IPC.Games.OnGameExit, listener);
      return () => ipcRenderer.removeListener(IPC.Games.OnGameExit, listener);
    }
  }
} as const;

export type VellumApi = typeof api;

if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('api', api);
  } catch (err) {
    console.error('Failed to expose api via contextBridge:', err);
  }
} else {
  (globalThis as unknown as { api: VellumApi }).api = api;
}
