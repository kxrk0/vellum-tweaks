import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Plus, X } from 'lucide-react';
import { SettingsSection } from './SettingsSection';
import { SettingsRow } from './SettingsRow';
import { SettingsPanel } from './SettingsPanel';
import type { PrivacySettings, RedactionResult } from '@shared/types';
import { cn } from '@/lib/cn';
import { t } from '@/i18n';
import { useOrgLock } from '@/hooks/useOrgLock';

function usePrivacySettings() {
  const [settings, setSettings] = useState<PrivacySettings | null>(null);

  useEffect(() => {
    void window.api.privacy.get().then(setSettings);
    return window.api.privacy.onChanged(setSettings);
  }, []);

  const patch = async (update: Partial<PrivacySettings>): Promise<void> => {
    await window.api.privacy.save(update);
  };

  return { settings, patch };
}

export function PrivacySection() {
  const { settings, patch } = usePrivacySettings();
  // An org policy can force either of these; main merges the override over
  // the saved setting, so without this the toggle moved and came back.
  const localOnlyLock = useOrgLock('localOnly');
  const redactLock = useOrgLock('redactSecrets');
  // `disableTelemetry` has produced this lock since the policy loader was
  // written, and nothing rendered it.
  const telemetryLock = useOrgLock('telemetry');
  const [hostInput, setHostInput] = useState('');
  const [testInput, setTestInput] = useState('');
  const [testResult, setTestResult] = useState<RedactionResult | null>(null);
  const [testing, setTesting] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  if (!settings) {
    return <div className="text-[12px] text-text-muted">{t('common.loading')}</div>;
  }

  const toggle = (key: keyof PrivacySettings) => {
    void patch({ [key]: !settings[key] });
  };

  const addHost = () => {
    const h = hostInput.trim().toLowerCase();
    if (!h || settings.allowedHosts.includes(h)) {
      setHostInput('');
      return;
    }
    void patch({ allowedHosts: [...settings.allowedHosts, h] });
    setHostInput('');
    inputRef.current?.focus();
  };

  const removeHost = (host: string) => {
    void patch({ allowedHosts: settings.allowedHosts.filter((x) => x !== host) });
  };

  const runTest = async () => {
    if (!testInput.trim()) return;
    setTesting(true);
    try {
      const result = await window.api.privacy.testRedact(testInput);
      setTestResult(result);
    } finally {
      setTesting(false);
    }
  };

  const restoreDefaults = () => {
    void patch({
      localOnly: false,
      redactSecrets: true,
      redactPii: false,
      redactFilePaths: false,
      blockUpdateChecks: false,
      allowedHosts: [],
    });
  };

  return (
    <SettingsSection
      title={t('privtab.title')}
      description={t('privtab.desc')}
      onRestoreDefaults={restoreDefaults}
    >
      <>
        <SettingsPanel title={t('privtab.panelEgress')} note={t('privtab.panelEgressNote')}>
          <SettingsRow
            variant="toggle"
            label={t('privtab.localOnly')}
            checked={settings.localOnly}
            onChange={() => toggle('localOnly')}
            lock={localOnlyLock}
          />
          {settings.localOnly && (
            <div className="mt-3 flex items-start gap-2 rounded-lg border border-amber-500/25 bg-amber-500/8 px-3 py-2">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
              <p className="text-[11.5px] leading-relaxed text-amber-300/80">
                {t('privtab.localOnlyWarn')}
              </p>
            </div>
          )}
        </SettingsPanel>

        <SettingsPanel title={t('privtab.redaction')} note={t('privtab.panelRedactionNote')}>
          <SettingsRow
            variant="toggle"
            label={t('privtab.redactSecrets')}
            checked={settings.redactSecrets}
            onChange={() => toggle('redactSecrets')}
            lock={redactLock}
          />
          <SettingsRow
            variant="toggle"
            label={t('privtab.redactPii')}
            checked={settings.redactPii}
            onChange={() => toggle('redactPii')}
          />
          <SettingsRow
            variant="toggle"
            label={t('privtab.redactPaths')}
            checked={settings.redactFilePaths}
            onChange={() => toggle('redactFilePaths')}
          />
        </SettingsPanel>

        <SettingsPanel title={t('privtab.updates')} note={t('privtab.panelUpdatesNote')}>
          <SettingsRow
            variant="toggle"
            label={t('privtab.blockUpdateChecks')}
            checked={settings.blockUpdateChecks}
            onChange={() => toggle('blockUpdateChecks')}
            lock={telemetryLock}
          />
        </SettingsPanel>

        {settings.localOnly && (
          <SettingsPanel title={t('privtab.allowedHosts')} note={t('privtab.allowedHostsDesc')}>
            <div>
              {/* Chip list */}
              {settings.allowedHosts.length > 0 && (
                <div className="mb-3 flex flex-wrap gap-1.5">
                  {settings.allowedHosts.map((host) => (
                    <span
                      key={host}
                      className="inline-flex items-center gap-1 rounded-full border border-border-faint bg-bg-elevated px-2.5 py-0.5 font-mono text-[11px] text-text-secondary"
                    >
                      {host}
                      <button
                        type="button"
                        onClick={() => removeHost(host)}
                        className="ml-0.5 rounded-full p-0.5 text-text-muted hover:text-text-primary"
                        aria-label={t('common.remove')}
                      >
                        <X className="h-2.5 w-2.5" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
              {/* Add host */}
              <div className="flex items-center gap-2">
                <input
                  ref={inputRef}
                  type="text"
                  value={hostInput}
                  onChange={(e) => setHostInput(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') addHost(); }}
                  placeholder={t('privtab.hostExample')}
                  className="h-8 flex-1 rounded-md border border-border bg-bg-elevated px-3 font-mono text-[12px] text-text-primary outline-none placeholder:text-text-muted focus:border-border-strong"
                />
                <button
                  type="button"
                  onClick={addHost}
                  disabled={!hostInput.trim()}
                  className={cn(
                    'inline-flex h-8 items-center gap-1.5 rounded-md border px-3 text-[12px] transition-colors disabled:opacity-40',
                    'border-border-faint text-text-tertiary hover:border-border hover:text-text-secondary'
                  )}
                >
                  <Plus className="h-3.5 w-3.5" />
                  {t('common.add')}
                </button>
              </div>
            </div>
          </SettingsPanel>
        )}

        <SettingsPanel title={t('privtab.testRedaction')} note={t('privtab.testDesc')}>
          <div className="space-y-3">
            <textarea
              value={testInput}
              onChange={(e) => setTestInput(e.target.value)}
              placeholder={t('privtab.testPlaceholder')}
              rows={4}
              className="w-full rounded-md border border-border bg-bg-elevated px-3 py-2 font-mono text-[12px] text-text-primary outline-none placeholder:text-text-muted focus:border-border-strong resize-none"
            />
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void runTest()}
                disabled={!testInput.trim() || testing}
                className={cn(
                  'vlm-cta h-8 px-4 text-[12px]',
                  testing && 'opacity-60 cursor-not-allowed'
                )}
              >
                {testing ? t('privtab.running') : t('privtab.runRedaction')}
              </button>
              {testResult && (
                <span className="text-[11.5px] text-text-tertiary">
                  {testResult.matches.length === 0
                    ? t('privtab.noMatches')
                    : t('privtab.redactedCount', { count: testResult.matches.length })}
                </span>
              )}
            </div>
            {testResult && (
              <div className="rounded-md border border-border-faint bg-bg-elevated p-3">
                <div className="mb-1 font-mono text-[9.5px] uppercase tracking-[0.14em] text-text-muted">{t('privtab.result')}</div>
                <pre className="whitespace-pre-wrap font-mono text-[12px] text-text-primary">{testResult.text}</pre>
              </div>
            )}
          </div>
        </SettingsPanel>
      </>
    </SettingsSection>
  );
}
