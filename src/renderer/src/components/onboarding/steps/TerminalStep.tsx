import { useEffect, useState } from 'react';
import { TerminalSquare, Check, Download, Loader2 } from 'lucide-react';
import { t } from '@/i18n';
import type { PortableGitStatus } from '@shared/types';

interface Props {
  onNext: () => void;
  onBack: () => void;
}

function pct(s: PortableGitStatus): number {
  if (!s.totalBytes) return 0;
  return Math.min(100, Math.round((s.downloadedBytes / s.totalBytes) * 100));
}

/**
 * Terminal setup — installs a real bash shell (portable Git for Windows) so
 * the agent's terminal runs &&-chains and POSIX operators the way models
 * expect. On macOS/Linux the system shell already covers this, so the step
 * is informational and immediately skippable.
 */
export function TerminalStep({ onNext, onBack }: Props) {
  const [status, setStatus] = useState<PortableGitStatus | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const api = window.api?.portableGit;
    if (!api) return;
    void api.status().then(setStatus).catch(() => {});
    const unsub = api.onChanged((s) => {
      setStatus(s);
      if (s.state === 'installed' || s.state === 'failed' || s.state === 'unsupported') {
        setBusy(false);
      }
    });
    return unsub;
  }, []);

  const install = (): void => {
    const api = window.api?.portableGit;
    if (!api) return;
    setBusy(true);
    void api.install().then(setStatus).catch(() => setBusy(false));
  };

  const state = status?.state ?? 'idle';
  const installed = state === 'installed';
  const unsupported = state === 'unsupported';
  const downloading = state === 'downloading' || state === 'extracting';

  return (
    <div className="flex flex-col flex-1">
      <div className="animate-rise" style={{ animationDelay: '0ms' }}>
        <h2 className="vlm-onboarding-step-title">{t('onb.termTitle')}</h2>
        <p className="vlm-onboarding-step-subtitle">
          {t('onb.termSubtitle')}
        </p>
      </div>

      <div className="mt-8 animate-rise" style={{ animationDelay: '60ms' }}>
        <div className="vlm-onboarding-card flex items-start gap-4">
          <span className="vlm-onboarding-tool-glyph">
            <TerminalSquare className="h-5 w-5" strokeWidth={1.6} />
          </span>

          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-[13px] font-medium text-text-primary">{t('onb.termShell')}</span>
              {installed && (
                <span className="vlm-onboarding-badge-ok">
                  <Check className="h-3 w-3" /> {t('onb.termReady')}
                </span>
              )}
            </div>
            <p className="text-[11.5px] text-text-tertiary mt-1 leading-relaxed">
              {unsupported
                ? t('onb.termUnsupported')
                : installed
                  ? t('onb.termInstalled')
                  : t('onb.termInstallDesc')}
            </p>

            {downloading && status && (
              <div className="mt-3">
                <div className="vlm-onboarding-progress-track">
                  <div
                    className="vlm-onboarding-progress-fill"
                    style={{ width: `${pct(status)}%` }}
                  />
                </div>
                <span className="text-[10px] text-text-muted mt-1.5 inline-block">
                  {state === 'extracting' ? t('onb.termExtracting') : t('onb.termDownloading', { pct: pct(status) })}
                </span>
              </div>
            )}

            {state === 'failed' && (
              <p className="text-[11px] text-red-400 mt-2">
                {status?.error ?? t('onb.termFailed')} {t('onb.termRetryHint')}
              </p>
            )}

            {!installed && !unsupported && (
              <button
                type="button"
                onClick={install}
                disabled={busy || downloading}
                className="vlm-onboarding-tool-btn mt-3"
              >
                {downloading ? (
                  <><Loader2 className="h-3.5 w-3.5 animate-spin" /> {t('onb.termInstalling')}</>
                ) : state === 'failed' ? (
                  <><Download className="h-3.5 w-3.5" /> {t('onb.termRetry')}</>
                ) : (
                  <><Download className="h-3.5 w-3.5" /> {t('onb.termInstall')}</>
                )}
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="flex items-center justify-between mt-auto pt-8 animate-rise" style={{ animationDelay: '120ms' }}>
        <button
          type="button"
          onClick={onBack}
          className="text-[12px] text-text-tertiary hover:text-text-primary transition-colors px-2 py-1 rounded"
        >
          {t('onb.back')}
        </button>
        <button
          type="button"
          onClick={onNext}
          className="vlm-cta h-[36px] px-5 text-[13px]"
        >
          {installed || unsupported ? t('onb.continue') : t('onb.skip')}
        </button>
      </div>
    </div>
  );
}
