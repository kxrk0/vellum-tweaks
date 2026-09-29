import { useEffect, useRef, useState } from 'react';
import { SettingsSection } from './SettingsSection';
import { SettingsRow } from './SettingsRow';
import { SettingsPanel } from './SettingsPanel';
import { CodebaseIndexRow } from './CodebaseIndexRow';
import { useUpdater } from '@/stores/updater';
import { useChat } from '@/stores/chat';
import { toast } from '@/lib/toast';
import { unwrapIpcError } from '@/lib/ipc-error';
import { resetTour, FeatureTour } from '../onboarding/FeatureTour';
import { LOCALES, pluralKey, t, useLocaleStore, useT } from '@/i18n';
import { runnerProbeNotes } from '@/lib/runner-check';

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
  const [failoverProvider, setFailoverProvider] = useState('');
  const [autoContext, setAutoContext] = useState(false);
  const [osNotifications, setOsNotifications] = useState(true);
  const [failoverModel, setFailoverModel] = useState('');

  // Feature-tour replay — exposed in Settings so users can re-run the
  // walk-through after the first-launch flow has dismissed itself.
  const [tourOpen, setTourOpen] = useState(false);

  // @docs sources — library documentation ingested into the vector index.
  const [docsSources, setDocsSources] = useState<Array<{ url: string; chunks: number }>>([]);
  const [docsUrl, setDocsUrl] = useState('');
  const [docsBusy, setDocsBusy] = useState(false);

  useEffect(() => {
    void window.api.index?.listDocs?.().then(setDocsSources).catch(() => {});
  }, []);

  const addDocsSource = async (): Promise<void> => {
    const url = docsUrl.trim();
    if (!url || docsBusy) return;
    setDocsBusy(true);
    try {
      const { chunks } = await window.api.index.addDocs(url);
      toast.success(t('settings.docsAdded', { chunks }));
      setDocsUrl('');
      setDocsSources(await window.api.index.listDocs());
    } catch (err) {
      toast.error(unwrapIpcError(err));
    } finally {
      setDocsBusy(false);
    }
  };

  const removeDocsSource = async (url: string): Promise<void> => {
    try {
      await window.api.index.removeDocs(url);
      setDocsSources(await window.api.index.listDocs());
    } catch {
      /* list refresh failure is non-fatal */
    }
  };

  // Multi-root — read-only attached folders.
  const [attachedRoots, setAttachedRoots] = useState<Array<{ name: string; path: string }>>([]);

  useEffect(() => {
    void window.api.workspace.listAttachedRoots?.().then(setAttachedRoots).catch(() => {});
  }, []);

  const attachFolder = async (): Promise<void> => {
    try {
      const added = await window.api.workspace.attachRoot();
      if (added) {
        toast.success(t('settings.attachedAdded', { name: added.name }));
        setAttachedRoots(await window.api.workspace.listAttachedRoots());
      }
    } catch (err) {
      toast.error(unwrapIpcError(err));
    }
  };

  const detachFolder = async (name: string): Promise<void> => {
    try {
      await window.api.workspace.detachRoot(name);
      setAttachedRoots(await window.api.workspace.listAttachedRoots());
    } catch {
      /* non-fatal */
    }
  };

  // Remote runners — named vellum-serve endpoints for /remote dispatch.
  const [remoteRunners, setRemoteRunners] = useState<Array<{ name: string; url: string }>>([]);
  const [runnerName, setRunnerName] = useState('');
  const [runnerUrl, setRunnerUrl] = useState('');
  const [runnerToken, setRunnerToken] = useState('');
  // What the runner answered before it is saved. A warning holds the save
  // until the user says so; an error holds it until the fields change.
  const [runnerCheck, setRunnerCheck] = useState<
    | { state: 'checking' }
    | { state: 'error'; message: string }
    | { state: 'warn'; notes: string[] }
    | null
  >(null);

  useEffect(() => {
    void window.api.remote?.list?.().then(setRemoteRunners).catch(() => {});
  }, []);

  /** Asks the runner first; saves at once when nothing is wrong with it. */
  const checkRunner = async (): Promise<void> => {
    setRunnerCheck({ state: 'checking' });
    let probe: import('@shared/types').RunnerProbe;
    try {
      probe = await window.api.remote.probe({ name: runnerName.trim(), url: runnerUrl.trim(), token: runnerToken.trim() });
    } catch (err) {
      setRunnerCheck({ state: 'error', message: unwrapIpcError(err) });
      return;
    }
    const notes = runnerProbeNotes(probe);
    if (notes.length > 0) {
      setRunnerCheck({ state: 'warn', notes });
      return;
    }
    await saveRunner(probe.root);
  };

  const saveRunner = async (root: string | null = null): Promise<void> => {
    try {
      await window.api.remote.save({
        name: runnerName.trim(),
        url: runnerUrl.trim(),
        token: runnerToken.trim(),
      });
      toast.success(
        root ? t('settings.runnerSavedRoot', { name: runnerName.trim(), root }) : t('settings.runnerSaved', { name: runnerName.trim() })
      );
      setRunnerCheck(null);
      setRunnerName('');
      setRunnerUrl('');
      setRunnerToken('');
      setRemoteRunners(await window.api.remote.list());
    } catch (err) {
      toast.error(unwrapIpcError(err));
    }
  };

  const removeRunner = async (name: string): Promise<void> => {
    try {
      await window.api.remote.remove(name);
      setRemoteRunners(await window.api.remote.list());
    } catch {
      /* non-fatal */
    }
  };

  useEffect(() => {
    void window.api.appSettings
      .get()
      .then((s) => {
        setHwAccel(s.hardwareAcceleration);
        setAutoUpdate(s.autoUpdate);
        setFailoverProvider(s.failoverProvider ?? '');
        setFailoverModel(s.failoverModel ?? '');
        setAutoContext(s.autoContext === true);
        setOsNotifications(s.osNotifications !== false);
      })
      .catch(() => {});
  }, []);

  const handleAutoContext = (v: boolean) => {
    setAutoContext(v);
    void window.api.appSettings.set({ autoContext: v });
  };

  const handleOsNotifications = (v: boolean) => {
    setOsNotifications(v);
    void window.api.appSettings.set({ osNotifications: v });
  };

  const FAILOVER_PROVIDERS = [
    'anthropic',
    'openai',
    'google',
    'openrouter',
    'groq',
    'deepseek',
    'ollama',
  ] as const;
  const handleFailoverProvider = (v: string) => {
    setFailoverProvider(v);
    void window.api.appSettings.set({
      failoverProvider: (v || null) as never,
      failoverModel: v ? failoverModel || null : null,
    });
    if (!v) setFailoverModel('');
  };
  const handleFailoverModel = (v: string) => {
    setFailoverModel(v);
    void window.api.appSettings.set({ failoverModel: v.trim() || null });
  };

  const updaterState = useUpdater((s) => s.state);
  const setUpdaterState = useUpdater((s) => s.setState);

  // About block — the app version, from the main process.
  //
  // The Electron / Chrome / platform line that used to sit under it went with
  // this pass (user call 2026-09-15): it named the versions of things the user
  // did not install and cannot change, in a settings panel about THEIR install.
  // A crash report needs those numbers; a person reading About does not, and
  // main already writes them to the boot log where a report can find them.
  const appVersion = useChat((s) => s.version);

  const checkForUpdates = () => {
    void window.api.updater
      .check()
      .then((s) => setUpdaterState(s))
      .catch(() => {});
  };

  const updateStatusLabel =
    updaterState.status === 'checking' ? tt('settings.updateChecking')
    : updaterState.status === 'available' ? tt('settings.updateAvailable', { version: updaterState.info.version })
    : updaterState.status === 'downloading' ? tt('settings.updateDownloading', { percent: Math.round(updaterState.progress.percent) })
    : updaterState.status === 'downloaded' ? tt('settings.updateReady')
    : updaterState.status === 'blocked' ? tt('settings.updateBlocked')
    : updaterState.status === 'error' ? tt('settings.updateFailed')
    : tt('settings.updateCheckNow');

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
      const count = Object.keys(bundle.localStorage).length;
      toast.success(t(pluralKey('settings.exported', count), { count }));
    } catch (err) {
      toast.error(t('settings.exportFailed', { message: unwrapIpcError(err) }));
    }
  };

  const handleImport = (): void => fileInputRef.current?.click();

  const handleImportFile = async (file: File): Promise<void> => {
    try {
      const text = await file.text();
      const parsed: SettingsBundle = JSON.parse(text);
      if (parsed.version !== SETTINGS_EXPORT_VERSION) {
        toast.error(t('settings.importBadVersion', { found: parsed.version, expected: SETTINGS_EXPORT_VERSION }));
        return;
      }
      if (!parsed.localStorage || typeof parsed.localStorage !== 'object') {
        toast.error(t('settings.importMissingSection'));
        return;
      }
      let applied = 0;
      for (const [k, v] of Object.entries(parsed.localStorage)) {
        if (typeof k !== 'string' || typeof v !== 'string') continue;
        if (!LOCALSTORAGE_EXPORT_PREFIXES.some((p) => k.startsWith(p))) continue;
        localStorage.setItem(k, v);
        applied++;
      }
      toast.success(t(pluralKey('settings.imported', applied), { count: applied }));
    } catch (err) {
      toast.error(t('settings.importFailed', { message: unwrapIpcError(err) }));
    }
  };

  return (
    <SettingsSection
      title={tt('settings.general')}
      description={tt('settings.generalDesc')}
      onRestoreDefaults={restoreDefaults}
    >
      <SettingsPanel
        title={tt('settings.panelApp')}
        note={tt('settings.panelAppNote')}
      >
        <SettingsRow
          variant="select"
          label={tt('settings.language')}
          value={locale}
          onChange={setLocale}
          options={LOCALES.map((l) => ({ value: l.id, label: l.nativeName }))}
        />
        <SettingsRow
          variant="toggle"
          label={tt('settings.autoUpdate')}
          checked={autoUpdate}
          onChange={handleAutoUpdate}
        />
        <SettingsRow
          variant="toggle"
          label={tt('settings.hwAccel')}
          description={hwAccelDirty ? tt('settings.hwAccelDescDirty') : tt('settings.hwAccelDesc')}
          checked={hwAccel}
          onChange={handleHwAccel}
        />
        <SettingsRow
          variant="toggle"
          label={tt('settings.osNotifications')}
          description={tt('settings.osNotificationsDesc')}
          checked={osNotifications}
          onChange={handleOsNotifications}
        />
      </SettingsPanel>

      <SettingsPanel
        title={tt('settings.panelAgent')}
        note={tt('settings.panelAgentNote')}
      >
        <SettingsRow
          variant="toggle"
          label={tt('settings.autoContext')}
          checked={autoContext}
          onChange={handleAutoContext}
        />
        <SettingsRow
          variant="select"
          label={tt('settings.failover')}
          value={failoverProvider}
          onChange={handleFailoverProvider}
          options={[
            { value: '', label: tt('settings.failoverOff') },
            ...FAILOVER_PROVIDERS.map((p) => ({ value: p, label: p })),
          ]}
        />
        {failoverProvider && (
          <SettingsRow
            variant="custom"
            label={tt('settings.failoverModel')}
            description={tt('settings.failoverModelDesc')}
            control={
              <input
                type="text"
                value={failoverModel}
                onChange={(e) => handleFailoverModel(e.target.value)}
                placeholder={tt('settings.failoverModelPlaceholder')}
                spellCheck={false}
                className="h-7 w-56 rounded-md border border-border-faint bg-transparent px-2 font-mono text-[11.5px] text-text-secondary outline-none transition-colors focus:border-border-strong"
              />
            }
          />
        )}
      </SettingsPanel>

      <SettingsPanel
        title={tt('settings.panelSources')}
        note={tt('settings.panelSourcesNote')}
      >
        <CodebaseIndexRow />
        <SettingsRow
          variant="custom"
          label={tt('settings.docsSources')}
          control={
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={docsUrl}
                onChange={(e) => setDocsUrl(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') void addDocsSource(); }}
                placeholder="https://docs.example.com/guide"
                spellCheck={false}
                className="h-7 w-56 rounded-md border border-border-faint bg-transparent px-2 font-mono text-[11.5px] text-text-secondary outline-none transition-colors focus:border-border-strong"
              />
              <button
                type="button"
                onClick={() => void addDocsSource()}
                disabled={docsBusy || !docsUrl.trim()}
                className="inline-flex h-7 items-center rounded-md border border-border-faint px-3 text-[11.5px] text-text-tertiary transition-colors hover:border-border-default hover:text-text-secondary disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {docsBusy ? '…' : tt('settings.docsAdd')}
              </button>
            </div>
          }
        />
        {docsSources.length > 0 && (
          <div className="flex flex-col gap-1 px-1 pb-1">
            {docsSources.map((s) => (
              <div
                key={s.url}
                className="flex items-center gap-2 rounded-md px-2 py-1 text-[11.5px] text-text-tertiary"
              >
                <span className="min-w-0 flex-1 truncate font-mono" title={s.url}>{s.url}</span>
                <span className="shrink-0 font-mono text-[10.5px] text-text-muted">
                  {t('settings.docsChunks', { count: s.chunks })}
                </span>
                <button
                  type="button"
                  onClick={() => void removeDocsSource(s.url)}
                  className="shrink-0 rounded px-1.5 py-0.5 text-[10.5px] text-text-muted transition-colors hover:bg-[var(--bg-elevated)] hover:text-text-secondary"
                >
                  {tt('settings.docsRemove')}
                </button>
              </div>
            ))}
          </div>
        )}
        <SettingsRow
          variant="custom"
          label={tt('settings.attachedRoots')}
          control={
            <button
              type="button"
              onClick={() => void attachFolder()}
              className="inline-flex h-7 items-center rounded-md border border-border-faint px-3 text-[11.5px] text-text-tertiary transition-colors hover:border-border-default hover:text-text-secondary"
            >
              {tt('settings.attachedAttach')}
            </button>
          }
        />
        {attachedRoots.length > 0 && (
          <div className="flex flex-col gap-1 px-1 pb-1">
            {attachedRoots.map((r) => (
              <div
                key={r.name}
                className="flex items-center gap-2 rounded-md px-2 py-1 text-[11.5px] text-text-tertiary"
              >
                <span className="shrink-0 font-mono text-text-secondary">{`//${r.name}`}</span>
                <span className="min-w-0 flex-1 truncate font-mono text-[10.5px] text-text-muted" title={r.path}>
                  {r.path}
                </span>
                <button
                  type="button"
                  onClick={() => void detachFolder(r.name)}
                  className="shrink-0 rounded px-1.5 py-0.5 text-[10.5px] text-text-muted transition-colors hover:bg-[var(--bg-elevated)] hover:text-text-secondary"
                >
                  {tt('settings.docsRemove')}
                </button>
              </div>
            ))}
          </div>
        )}
      </SettingsPanel>

      <SettingsPanel
        title={tt('settings.panelRunners')}
        note={tt('settings.panelRunnersNote')}
      >
        <SettingsRow
          variant="custom"
          label={tt('settings.remoteRunners')}
          control={
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={runnerName}
                onChange={(e) => {
                  setRunnerName(e.target.value);
                  setRunnerCheck(null);
                }}
                placeholder={tt('settings.runnerName')}
                spellCheck={false}
                className="h-7 w-20 rounded-md border border-border-faint bg-transparent px-2 font-mono text-[11.5px] text-text-secondary outline-none transition-colors focus:border-border-strong"
              />
              <input
                type="text"
                value={runnerUrl}
                onChange={(e) => {
                  setRunnerUrl(e.target.value);
                  setRunnerCheck(null);
                }}
                placeholder="http://127.0.0.1:3839"
                spellCheck={false}
                className="h-7 w-40 rounded-md border border-border-faint bg-transparent px-2 font-mono text-[11.5px] text-text-secondary outline-none transition-colors focus:border-border-strong"
              />
              <input
                type="password"
                value={runnerToken}
                onChange={(e) => {
                  setRunnerToken(e.target.value);
                  setRunnerCheck(null);
                }}
                onKeyDown={(e) => { if (e.key === 'Enter') void checkRunner(); }}
                placeholder={tt('settings.runnerToken')}
                spellCheck={false}
                className="h-7 w-28 rounded-md border border-border-faint bg-transparent px-2 font-mono text-[11.5px] text-text-secondary outline-none transition-colors focus:border-border-strong"
              />
              <button
                type="button"
                onClick={() => void checkRunner()}
                disabled={!runnerName.trim() || !runnerUrl.trim() || !runnerToken.trim() || runnerCheck?.state === 'checking'}
                className="inline-flex h-7 items-center rounded-md border border-border-faint px-3 text-[11.5px] text-text-tertiary transition-colors hover:border-border-default hover:text-text-secondary disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {tt('settings.docsAdd')}
              </button>
            </div>
          }
        />
        {runnerCheck && (
          <div className="vlm-runner-check" role={runnerCheck.state === 'checking' ? 'status' : 'alert'}>
            {runnerCheck.state === 'checking' && <p className="vlm-runner-check-line">{tt('settings.runnerChecking')}</p>}
            {runnerCheck.state === 'error' && <p className="vlm-runner-check-line is-error">{runnerCheck.message}</p>}
            {runnerCheck.state === 'warn' && (
              <>
                {runnerCheck.notes.map((note) => (
                  <p key={note} className="vlm-runner-check-line is-warning">{note}</p>
                ))}
                <div className="vlm-runner-check-actions">
                  <button type="button" className="vlm-runner-check-btn" onClick={() => setRunnerCheck(null)}>
                    {tt('common.cancel')}
                  </button>
                  <button type="button" className="vlm-runner-check-btn is-primary" onClick={() => void saveRunner()}>
                    {tt('settings.runnerSaveAnyway')}
                  </button>
                </div>
              </>
            )}
          </div>
        )}
        {remoteRunners.length > 0 && (
          <div className="flex flex-col gap-1 px-1 pb-1">
            {remoteRunners.map((r) => (
              <div
                key={r.name}
                className="flex items-center gap-2 rounded-md px-2 py-1 text-[11.5px] text-text-tertiary"
              >
                <span className="shrink-0 font-mono text-text-secondary">{r.name}</span>
                <span className="min-w-0 flex-1 truncate font-mono text-[10.5px] text-text-muted" title={r.url}>
                  {r.url}
                </span>
                <button
                  type="button"
                  onClick={() => void removeRunner(r.name)}
                  className="shrink-0 rounded px-1.5 py-0.5 text-[10.5px] text-text-muted transition-colors hover:bg-[var(--bg-elevated)] hover:text-text-secondary"
                >
                  {tt('settings.docsRemove')}
                </button>
              </div>
            ))}
          </div>
        )}
      </SettingsPanel>

      <SettingsPanel
        title={tt('settings.panelInstall')}
        note={tt('settings.panelInstallNote')}
      >
        <SettingsRow
          variant="custom"
          label={tt('settings.about')}
          control={
            <div className="text-right font-mono text-[11px] leading-relaxed text-text-secondary">
              Vellum Code{appVersion ? ` v${appVersion}` : ''}
            </div>
          }
        />
        <SettingsRow
          variant="custom"
          label={tt('settings.softwareUpdate')}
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
          label={tt('settings.featureTour')}
          control={
            <button
              type="button"
              onClick={() => { resetTour(); setTourOpen(true); }}
              className="inline-flex h-7 items-center rounded-md border border-border-faint px-3 text-[11.5px] text-text-tertiary transition-colors hover:border-border-default hover:text-text-secondary"
            >
              {tt('settings.replayTour')}
            </button>
          }
        />
        <SettingsRow
          variant="custom"
          label={tt('settings.backup')}
          control={
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleExport}
                className="inline-flex h-7 items-center rounded-md border border-border-faint px-3 text-[11.5px] text-text-tertiary transition-colors hover:border-border-default hover:text-text-secondary"
              >
                {tt('settings.export')}
              </button>
              <button
                type="button"
                onClick={handleImport}
                className="inline-flex h-7 items-center rounded-md border border-border-faint px-3 text-[11.5px] text-text-tertiary transition-colors hover:border-border-default hover:text-text-secondary"
              >
                {tt('settings.import')}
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
      </SettingsPanel>

      <FeatureTour open={tourOpen} onClose={() => setTourOpen(false)} />
    </SettingsSection>
  );
}
