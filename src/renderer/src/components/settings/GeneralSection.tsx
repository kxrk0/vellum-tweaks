import { useEffect, useRef, useState } from 'react';
import { SettingsSection } from './SettingsSection';
import { SettingsRow } from './SettingsRow';
import { useUpdater } from '@/stores/updater';
import { toast } from '@/lib/toast';
import { resetTour, FeatureTour } from '../onboarding/FeatureTour';
import { LOCALES, useLocaleStore, useT } from '@/i18n';
import {
  autoExpandShell,
  setAutoExpandShell,
  autoExpandDiffs,
  setAutoExpandDiffs,
} from '@/lib/tool-view-prefs';

const LOCALSTORAGE_EXPORT_PREFIXES = ['vellum:', 'vellum.'];
const SETTINGS_EXPORT_VERSION = 1 as const;

interface SettingsBundle {
  version: typeof SETTINGS_EXPORT_VERSION;
  exportedAt: string;
  localStorage: Record<string, string>;
}

function collectLocalStorageBundle(): SettingsBundle {
  const out: Record<string, string> = {};
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (!k) continue;
    if (LOCALSTORAGE_EXPORT_PREFIXES.some((p) => k.startsWith(p))) {
      const v = localStorage.getItem(k);
      if (v !== null) out[k] = v;
    }
  }
  return {
    version: SETTINGS_EXPORT_VERSION,
    exportedAt: new Date().toISOString(),
    localStorage: out,
  };
}

function downloadJson(filename: string, body: string): void {
  const blob = new Blob([body], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function GeneralSection() {
  const locale = useLocaleStore((s) => s.locale);
  const setLocale = useLocaleStore((s) => s.setLocale);
  const tt = useT();
  // Auto-update and hardware acceleration are process-wide and read by main,
  // so they persist via the AppSettings IPC bridge — not localStorage (which
  // the main process can't read). Both initialise to their defaults and are
  // overwritten once the IPC resolves.
  const [autoUpdate, setAutoUpdate] = useState(true);
  const [hwAccel, setHwAccel] = useState(true);
  const [hwAccelDirty, setHwAccelDirty] = useState(false);

  // Feature-tour replay — exposed in Settings so users can re-run the
  // walk-through after the first-launch flow has dismissed itself.
  const [tourOpen, setTourOpen] = useState(false);

  // Tool-card auto-expand prefs (localStorage-backed; new cards follow).
  const [expandShell, setExpandShell] = useState(autoExpandShell);
  const [expandDiffs, setExpandDiffs] = useState(autoExpandDiffs);
  const handleExpandShell = (v: boolean) => {
    setExpandShell(v);
    setAutoExpandShell(v);
  };
  const handleExpandDiffs = (v: boolean) => {
    setExpandDiffs(v);
    setAutoExpandDiffs(v);
  };

  useEffect(() => {
    void window.api.appSettings
      .get()
      .then((s) => {
        setHwAccel(s.hardwareAcceleration);
        setAutoUpdate(s.autoUpdate);
      })
      .catch(() => {});
  }, []);

  const updaterState = useUpdater((s) => s.state);
  const setUpdaterState = useUpdater((s) => s.setState);

  const checkForUpdates = () => {
    void window.api.updater
      .check()
      .then((s) => setUpdaterState(s))
      .catch(() => {});
  };

  const updateStatusLabel =
    updaterState.status === 'checking' ? 'Checking…'
    : updaterState.status === 'available' ? `v${updaterState.info.version} available`
    : updaterState.status === 'downloading' ? `Downloading ${Math.round(updaterState.progress.percent)}%`
    : updaterState.status === 'downloaded' ? 'Ready to install'
    : updaterState.status === 'error' ? 'Check failed'
    : 'Check now';

  const handleAutoUpdate = (v: boolean) => {
    setAutoUpdate(v);
    void window.api.appSettings.set({ autoUpdate: v });
  };
  const handleHwAccel = (v: boolean) => {
    setHwAccel(v);
    setHwAccelDirty(true);
    void window.api.appSettings.set({ hardwareAcceleration: v });
  };

  const restoreDefaults = () => {
    handleAutoUpdate(true);
    handleHwAccel(true);
    handleExpandShell(false);
    handleExpandDiffs(false);
  };

  // Settings export — bundles every localStorage entry under vellum:* or
  // vellum.* into a single JSON download. Covers prefs, pinned chats,
  // starred messages, draft persistence, recent workspaces, scopes, etc.
  // Secret keys (DPAPI-encrypted in main process) are NOT included —
  // they stay on the machine they were entered on.
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleExport = (): void => {
    try {
      const bundle = collectLocalStorageBundle();
      const filename = `vellum-settings-${new Date().toISOString().slice(0, 10)}.json`;
      downloadJson(filename, JSON.stringify(bundle, null, 2));
      toast.success(`Exported ${Object.keys(bundle.localStorage).length} setting${Object.keys(bundle.localStorage).length === 1 ? '' : 's'}.`);
    } catch (err) {
      toast.error(`Export failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleImport = (): void => fileInputRef.current?.click();

  const handleImportFile = async (file: File): Promise<void> => {
    try {
      const text = await file.text();
      const parsed: SettingsBundle = JSON.parse(text);
      if (parsed.version !== SETTINGS_EXPORT_VERSION) {
        toast.error(`Unsupported export version ${parsed.version}; expected ${SETTINGS_EXPORT_VERSION}.`);
        return;
      }
      if (!parsed.localStorage || typeof parsed.localStorage !== 'object') {
        toast.error('Bundle is missing the localStorage section.');
        return;
      }
      let applied = 0;
      for (const [k, v] of Object.entries(parsed.localStorage)) {
        if (typeof k !== 'string' || typeof v !== 'string') continue;
        if (!LOCALSTORAGE_EXPORT_PREFIXES.some((p) => k.startsWith(p))) continue;
        localStorage.setItem(k, v);
        applied++;
      }
      toast.success(`Imported ${applied} setting${applied === 1 ? '' : 's'}. Restart for everything to take effect.`);
    } catch (err) {
      toast.error(`Import failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  return (
    <SettingsSection
      title="General"
      description="Application-wide defaults. Changes take effect immediately unless noted."
      onRestoreDefaults={restoreDefaults}
    >
      <div className="vlm-settings-card">
        <SettingsRow
          variant="select"
          label={tt('settings.language')}
          description={tt('settings.languageHint')}
          value={locale}
          onChange={setLocale}
          options={LOCALES.map((l) => ({ value: l.id, label: l.nativeName }))}
        />
        <SettingsRow
          variant="toggle"
          label="Auto-update"
          description="Automatically download updates in the background and install them on the next quit. When off, you check and download manually below."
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
          variant="toggle"
          label="Auto-expand terminal output"
          description="Open the output body of shell commands (execute_command) as soon as the card appears, instead of behind a click. Applies to new tool cards."
          checked={expandShell}
          onChange={handleExpandShell}
        />
        <SettingsRow
          variant="toggle"
          label="Auto-expand file diffs"
          description="Open the inline before/after diff on file edits as soon as the card appears. Applies to new tool cards."
          checked={expandDiffs}
          onChange={handleExpandDiffs}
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
        <SettingsRow
          variant="custom"
          label="Settings backup"
          description="Export every Vellum preference, pinned chat, star, and draft into a JSON file you can re-import on another machine. API keys (DPAPI-encrypted in main process) stay on the machine they were entered on."
          control={
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleExport}
                className="inline-flex h-7 items-center rounded-md border border-border-faint px-3 text-[11.5px] text-text-tertiary transition-colors hover:border-border-default hover:text-text-secondary"
              >
                Export…
              </button>
              <button
                type="button"
                onClick={handleImport}
                className="inline-flex h-7 items-center rounded-md border border-border-faint px-3 text-[11.5px] text-text-tertiary transition-colors hover:border-border-default hover:text-text-secondary"
              >
                Import…
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="application/json,.json"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleImportFile(f);
                  e.currentTarget.value = '';
                }}
              />
            </div>
          }
        />
      </div>

      <FeatureTour open={tourOpen} onClose={() => setTourOpen(false)} />
    </SettingsSection>
  );
}
