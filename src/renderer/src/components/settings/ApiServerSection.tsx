import { useCallback, useEffect, useState } from 'react';
import { Check, Copy, Eye, EyeOff } from 'lucide-react';
import { SettingsSection } from './SettingsSection';
import { SettingsRow } from './SettingsRow';
import { toast } from '@/lib/toast';
import { unwrapIpcError } from '@/lib/ipc-error';
import { t, useT } from '@/i18n';
import type { ApiServerStatus } from '@shared/types';

/**
 * ApiServerSection — start/stop the localhost HTTP API server and hand out
 * its two bearer tokens: the FULL token (all routes, can drive the agent)
 * and the READ-ONLY token (GET routes only — safe for dashboards/monitors).
 * Tokens render masked; the eye toggle reveals, the copy button never
 * requires revealing first.
 */

function TokenRow({ label, description, value }: { label: string; description: string; value: string | null }) {
  const tt = useT();
  const [shown, setShown] = useState(false);
  const [copied, setCopied] = useState(false);

  const copy = useCallback(() => {
    if (!value) return;
    void navigator.clipboard.writeText(value).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    });
  }, [value]);

  return (
    <SettingsRow
      variant="custom"
      label={label}
      description={description}
      control={
        <div className="flex items-center gap-1.5">
          <code className="max-w-[220px] truncate rounded-md border border-border-faint bg-transparent px-2 py-1 font-mono text-[11px] text-text-tertiary">
            {value ? (shown ? value : '••••••••••••••••') : tt('settings.apiTokenNone')}
          </code>
          <button
            type="button"
            className="grid h-7 w-7 place-items-center rounded-md border border-border-faint text-text-tertiary transition-colors hover:border-border-default hover:text-text-secondary disabled:opacity-40"
            onClick={() => setShown((v) => !v)}
            disabled={!value}
            title={shown ? tt('settings.apiTokenHide') : tt('settings.apiTokenShow')}
            aria-label={shown ? tt('settings.apiTokenHide') : tt('settings.apiTokenShow')}
          >
            {shown ? <EyeOff size={12} strokeWidth={2} /> : <Eye size={12} strokeWidth={2} />}
          </button>
          <button
            type="button"
            className="grid h-7 w-7 place-items-center rounded-md border border-border-faint text-text-tertiary transition-colors hover:border-border-default hover:text-text-secondary disabled:opacity-40"
            onClick={copy}
            disabled={!value}
            title={copied ? tt('common.copied') : tt('settings.apiTokenCopy')}
            aria-label={tt('settings.apiTokenCopy')}
          >
            {copied ? <Check size={12} strokeWidth={2} /> : <Copy size={12} strokeWidth={2} />}
          </button>
        </div>
      }
    />
  );
}

export function ApiServerSection() {
  const tt = useT();
  const [status, setStatus] = useState<ApiServerStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [portDraft, setPortDraft] = useState('');

  const refresh = useCallback(() => {
    void window.api.apiServer
      .status()
      .then((s) => {
        setStatus(s);
        if (s.port) setPortDraft(String(s.port));
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const toggle = useCallback(async () => {
    if (!status) return;
    setBusy(true);
    try {
      const next = status.running
        ? await window.api.apiServer.stop()
        : await window.api.apiServer.start(
            /^\d+$/.test(portDraft.trim()) ? parseInt(portDraft.trim(), 10) : undefined
          );
      setStatus(next);
      if (next.port) setPortDraft(String(next.port));
      toast.success(
        next.running
          ? t('settings.apiServerStarted', { port: next.port ?? 0 })
          : t('settings.apiServerStopped')
      );
    } catch (err) {
      toast.error(unwrapIpcError(err));
    } finally {
      setBusy(false);
    }
  }, [status, portDraft]);

  const running = status?.running === true;

  return (
    <SettingsSection title={tt('settings.apiServer')} description={tt('settings.apiServerDesc')}>
      <div className="vlm-settings-card">
        <SettingsRow
          variant="custom"
          label={tt('settings.apiServerState')}
          description={
            running
              ? tt('settings.apiServerRunning', { port: status?.port ?? 0 })
              : tt('settings.apiServerStoppedDesc')
          }
          control={
            <div className="flex items-center gap-2">
              {!running && (
                <input
                  type="text"
                  value={portDraft}
                  onChange={(e) => setPortDraft(e.target.value)}
                  placeholder="3839"
                  spellCheck={false}
                  inputMode="numeric"
                  className="h-7 w-20 rounded-md border border-border-faint bg-transparent px-2 font-mono text-[11.5px] text-text-secondary outline-none transition-colors focus:border-border-strong"
                  aria-label={tt('settings.apiServerPort')}
                />
              )}
              <button
                type="button"
                onClick={() => void toggle()}
                disabled={busy || !status}
                className="inline-flex h-7 items-center rounded-md border border-border-faint px-3 text-[11.5px] text-text-tertiary transition-colors hover:border-border-default hover:text-text-secondary disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {running ? tt('settings.apiServerStop') : tt('settings.apiServerStart')}
              </button>
            </div>
          }
        />
        <TokenRow
          label={tt('settings.apiFullToken')}
          description={tt('settings.apiFullTokenDesc')}
          value={status?.token ?? null}
        />
        <TokenRow
          label={tt('settings.apiReadToken')}
          description={tt('settings.apiReadTokenDesc')}
          value={status?.readToken ?? null}
        />
      </div>
    </SettingsSection>
  );
}
