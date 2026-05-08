export const IPC = {
  System: {
    GetInfo: 'system:get-info',
    OpenLogFolder: 'system:open-log-folder',
    CreateRestorePoint: 'system:create-restore-point',
    GetUsage: 'system:get-usage'
  },
  Elevation: {
    GetStatus: 'elevation:get-status',
    RelaunchAsAdmin: 'elevation:relaunch-as-admin'
  },
  Window: {
    Minimize: 'window:minimize',
    MaximizeToggle: 'window:maximize-toggle',
    Close: 'window:close',
    IsMaximized: 'window:is-maximized'
  },
  Tweaks: {
    List: 'tweaks:list',
    Apply: 'tweaks:apply',
    Revert: 'tweaks:revert',
    Check: 'tweaks:check',
    RevertAll: 'tweaks:revert-all',
    OpenBackupFolder: 'tweaks:open-backup-folder'
  },
  Services: {
    List: 'services:list',
    SetStartType: 'services:set-start-type',
    ApplyRecommended: 'services:apply-recommended'
  },
  Startup: {
    List: 'startup:list',
    SetEnabled: 'startup:set-enabled'
  },
  Cleanup: {
    Run: 'cleanup:run'
  },
  Apps: {
    List: 'apps:list',
    Remove: 'apps:remove'
  },
  Profiles: {
    ListBuiltIn: 'profiles:list-builtin'
  },
  Benchmark: {
    Run: 'benchmark:run'
  },
  Updates: {
    CheckNow: 'updates:check-now',
    DownloadNow: 'updates:download-now',
    OnEvent: 'updates:on-event',
    InstallNow: 'updates:install-now'
  },
  Account: {
    GetStatus: 'account:get-status',
    StartLogin: 'account:start-login',
    CancelLogin: 'account:cancel-login',
    ConfirmLogin: 'account:confirm-login',
    DeclineLogin: 'account:decline-login',
    SubmitManualCode: 'account:submit-manual-code',
    Logout: 'account:logout',
    OnLoginEvent: 'account:on-login-event',
    OnStatusChange: 'account:on-status-change'
  },
  Games: {
    ListProfiles: 'games:list-profiles',
    Detect: 'games:detect',
    AddManual: 'games:add-manual',
    RemoveManual: 'games:remove-manual',
    BoostAndPlay: 'games:boost-and-play',
    CancelBoost: 'games:cancel-boost',
    OpenExeDialog: 'games:open-exe-dialog',
    OpenImageDialog: 'games:open-image-dialog',
    SetCover: 'games:set-cover',
    RemoveCover: 'games:remove-cover',
    ListCovers: 'games:list-covers',
    ListPrefs: 'games:list-prefs',
    SetTrueStretch: 'games:set-true-stretch',
    OnBoostProgress: 'games:on-boost-progress',
    OnGameExit: 'games:on-game-exit'
  }
} as const;
