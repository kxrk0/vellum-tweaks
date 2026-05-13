import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Plus, X } from 'lucide-react';
import { SettingsSection } from './SettingsSection';
import { SettingsRow } from './SettingsRow';
import type { PrivacySettings, RedactionResult } from '@shared/types';
import { cn } from '@/lib/cn';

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
  const [hostInput, setHostInput] = useState('');
  const [testInput, setTestInput] = useState('');
  const [testResult, setTestResult] = useState<RedactionResult | null>(null);
  const [testing, setTesting] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  if (!settings) {
    return <div className="text-[12px] text-text-muted">Loading…</div>;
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
      blockTelemetry: true,
      allowedHosts: [],
    });
  };

  return (
    <SettingsSection
      title="Privacy"
      description="Control what data leaves your machine and how outbound prompts are sanitised."
      onRestoreDefaults={restoreDefaults}
    >
      <div className="space-y-6">
        {/* Egress gate */}
        <div>
          <div className="vlm-settings-card">
            <SettingsRow
              variant="toggle"
              label="Local-only mode"
              description="Block all outbound network requests, including LLM calls."
              checked={settings.localOnly}
              onChange={() => toggle('localOnly')}
            />
          </div>
          {settings.localOnly && (
            <div className="mt-2 flex items-start gap-2 rounded-md border border-amber-500/25 bg-amber-500/8 px-3 py-2">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
              <p className="text-[11.5px] leading-relaxed text-amber-300/80">
                Vellum will not function without an LLM provider unless you point it at a local model via the Providers settings.
              </p>
            </div>
          )}
        </div>

        {/* Redaction toggles */}
        <div>
          <div className="mb-2 vlm-mono-caps text-text-tertiary text-[10px]">Redaction</div>
          <div className="vlm-settings-card">
            <SettingsRow
              variant="toggle"
              label="Redact secrets"
              description="Strip API keys, tokens, AWS credentials, and private keys from outbound prompts."
              checked={settings.redactSecrets}
              onChange={() => toggle('redactSecrets')}
            />
            <SettingsRow
              variant="toggle"
              label="Redact emails & phones"
              description="Scrub email addresses and phone numbers from outbound prompts."
              checked={settings.redactPii}
              onChange={() => toggle('redactPii')}
            />
            <SettingsRow
              variant="toggle"
              label="Redact absolute paths"
              description="Replace absolute file paths with workspace-relative or <home> placeholders."
              checked={settings.redactFilePaths}
              onChange={() => toggle('redactFilePaths')}
            />
          </div>
        </div>

        {/* Telemetry */}
        <div>
          <div className="mb-2 vlm-mono-caps text-text-tertiary text-[10px]">Telemetry</div>
          <div className="vlm-settings-card">
            <SettingsRow
              variant="toggle"
              label="Block telemetry & auto-update probes"
              description="Prevent background network probes for analytics or update checks."
              checked={settings.blockTelemetry}
              onChange={() => toggle('blockTelemetry')}
            />
          </div>
        </div>

        {/* Allowed hosts */}
        {settings.localOnly && (
          <div>
            <div className="mb-2 vlm-mono-caps text-text-tertiary text-[10px]">Allowed hosts</div>
            <div className="vlm-surface-card px-3 py-3">
              <p className="mb-3 text-[11.5px] text-text-tertiary">
                Hosts that may receive outbound requests even in local-only mode. Useful for self-hosted LLMs.
              </p>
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
                        aria-label={`Remove ${host}`}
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
                  placeholder="e.g. localhost:11434"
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
                  Add
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Test redaction */}
        <div>
          <div className="mb-2 vlm-mono-caps text-text-tertiary text-[10px]">Test Redaction</div>
          <div className="vlm-surface-card px-3 py-3 space-y-3">
            <p className="text-[11.5px] text-text-tertiary">
              Preview how the current redaction settings would transform a sample text before it reaches the LLM.
            </p>
            <textarea
              value={testInput}
              onChange={(e) => setTestInput(e.target.value)}
              placeholder="Paste sample text here…"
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
                {testing ? 'Running…' : 'Run redaction'}
              </button>
              {testResult && (
                <span className="text-[11.5px] text-text-tertiary">
                  {testResult.matches.length === 0
                    ? 'No matches found.'
                    : `${testResult.matches.length} item${testResult.matches.length !== 1 ? 's' : ''} redacted.`}
                </span>
              )}
            </div>
            {testResult && (
              <div className="rounded-md border border-border-faint bg-bg-elevated p-3">
                <div className="mb-1 font-mono text-[9.5px] uppercase tracking-[0.14em] text-text-muted">Result</div>
                <pre className="whitespace-pre-wrap font-mono text-[12px] text-text-primary">{testResult.text}</pre>
              </div>
            )}
          </div>
        </div>
      </div>
    </SettingsSection>
  );
}
