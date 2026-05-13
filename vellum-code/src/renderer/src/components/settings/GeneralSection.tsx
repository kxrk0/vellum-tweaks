import { useEffect, useState } from 'react';
import { SettingsSection } from './SettingsSection';
import { SettingsRow } from './SettingsRow';
import { useUpdater } from '@/stores/updater';
import { resetTour, FeatureTour } from '../onboarding/FeatureTour';

const KEY_TELEMETRY = 'vellum.settings.general.telemetry';
const KEY_AUTO_UPDATE = 'vellum.settings.general.autoUpdate';

function load(key: string, fallback: boolean): boolean {
  const raw = localStorage.getItem(key);
  if (raw === null) return fallback;
  return raw === 'true';
}

function save(key: string, value: boolean): void {
  localStorage.setItem(key, String(value));
}

export function GeneralSection() {
  const [telemetry, setTelemetry] = useState(() => load(KEY_TELEMETRY, false));
  const [autoUpdate, setAutoUpdate] = useState(() => load(KEY_AUTO_UPDATE, true));

  // Hardware acceleration is process-wide and read by main BEFORE whenReady,
  // so it must be persisted via the AppSettings IPC bridge — not localStorage.
  // We initialise to `true` (the default) and overwrite once the IPC resolves.
  const [hwAccel, setHwAccel] = useState(true);
  const [hwAccelDirty, setHwAccelDirty] = useState(false);

  // Feature-tour replay — exposed in Settings so users can re-run the
  // walk-through after the first-launch flow has dismissed itself.
  const [tourOpen, setTourOpen] = useState(false);

  useEffect(() => {
    void window.api.appSettings.get().then((s) => setHwAccel(s.hardwareAcceleration));
  }, []);

  const updaterState = useUpdater((s) => s.state);
  const setUpdaterState = useUpdater((s) => s.setState);

  const checkForUpdates = () => {
    void window.api.updater.check().then((s) => setUpdaterState(s));
  };

  const updateStatusLabel =
    updaterState.status === 'checking' ? 'Checking…'
    : updaterState.status === 'available' ? `v${updaterState.info.version} available`
    : updaterState.status === 'downloading' ? `Downloading ${Math.round(updaterState.progress.percent)}%`
    : updaterState.status === 'downloaded' ? 'Ready to install'
    : updaterState.status === 'error' ? 'Check failed'
    : 'Check now';

  const handleTelemetry = (v: boolean) => { setTelemetry(v); save(KEY_TELEMETRY, v); };
  const handleAutoUpdate = (v: boolean) => { setAutoUpdate(v); save(KEY_AUTO_UPDATE, v); };
  const handleHwAccel = (v: boolean) => {
    setHwAccel(v);
    setHwAccelDirty(true);
    void window.api.appSettings.set({ hardwareAcceleration: v });
  };

  const restoreDefaults = () => {
    handleTelemetry(false);
    handleAutoUpdate(true);
    handleHwAccel(true);
  };

  return (
    <SettingsSection
      title="General"
      description="Application-wide defaults. Changes take effect immediately unless noted."
      onRestoreDefaults={restoreDefaults}
    >
      <div className="vlm-settings-card">
        <SettingsRow
          variant="toggle"
          label="Telemetry"
          description="Send anonymous usage data to help improve Vellum. No prompts or file contents are ever sent."
          checked={telemetry}
          onChange={handleTelemetry}
        />
        <SettingsRow
          variant="toggle"
          label="Auto-update"
          description="Automatically download and install updates in the background."
          checked={autoUpdate}
          onChange={handleAutoUpdate}
        />
        <SettingsRow
          variant="toggle"
          label="Hardware Acceleration"
          description={
            hwAccelDirty
              ? 'Restart the app to apply this change. Disable if you see graphical artifacts or stutter on this GPU / driver.'
              : 'Use GPU acceleration for rendering. Default on. Disable if you see graphical artifacts or stutter; requires app restart.'
          }
          checked={hwAccel}
          onChange={handleHwAccel}
        />
        <SettingsRow
          variant="custom"
          label="Software Update"
          description="Check for and install the latest Vellum release."
          control={
            <button
              type="button"
              onClick={checkForUpdates}
              disabled={
                updaterState.status === 'checking' ||
                updaterState.status === 'downloading'
              }
              className="inline-flex h-7 items-center rounded-md border border-border-faint px-3 text-[11.5px] text-text-tertiary transition-colors hover:border-border-default hover:text-text-secondary disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {updateStatusLabel}
            </button>
          }
        />
        <SettingsRow
          variant="custom"
          label="Feature tour"
          description="Replay the post-onboarding walkthrough that points at the chat input, sidebar tabs, and command palette."
          control={
            <button
              type="button"
              onClick={() => { resetTour(); setTourOpen(true); }}
              className="inline-flex h-7 items-center rounded-md border border-border-faint px-3 text-[11.5px] text-text-tertiary transition-colors hover:border-border-default hover:text-text-secondary"
            >
              Replay tour
            </button>
          }
        />
      </div>
      <FeatureTour open={tourOpen} onClose={() => setTourOpen(false)} />
    </SettingsSection>
  );
}
