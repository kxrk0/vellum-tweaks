import { useEffect, useRef, useState } from 'react';
import { useUpdater } from '@/stores/updater';
import { toast } from '@/lib/toast';
import { t } from '@/i18n';

/**
 * Sticky top-of-window update banner.
 *
 * Two banner variants driven by UpdateState.status:
 *   - "downloaded"  → version info + Install Now + Dismiss
 *   - "downloading" → progress bar + version (if known from prior "available")
 *
 * Errors never get a banner: an updater failure is not actionable enough to
 * own a persistent strip of window (and the raw electron-updater message is a
 * multi-line HTTP dump). They surface as ONE short toast per distinct message
 * per session; the Settings → Software Update row shows "Check failed" for
 * anyone who goes looking.
 *
 * Dismiss is session-only (component-local boolean) — reappears on next boot.
 */
export function UpdateBanner() {
  const state = useUpdater((s) => s.state);
  const subscribe = useUpdater((s) => s.subscribe);
  const [dismissed, setDismissed] = useState(false);

  // Remember the last version string seen from "available" or "downloaded" so
  // the "downloading" variant can display it even though that state carries no
  // UpdateInfo (only UpdateProgress).
  const lastVersionRef = useRef<string | null>(null);
  if (state.status === 'available' || state.status === 'downloaded') {
    lastVersionRef.current = state.info.version;
  }

  useEffect(() => {
    const unsub = subscribe();
    return unsub;
  }, [subscribe]);

  // Un-dismiss when a new download cycle starts so the banner resurfaces.
  useEffect(() => {
    if (state.status === 'downloaded' || state.status === 'downloading') {
      setDismissed(false);
    }
  }, [state.status]);

  // Error → one compact toast per distinct message, never a banner.
  const toastedRef = useRef<string | null>(null);
  useEffect(() => {
    if (state.status !== 'error') return;
    const firstLine = state.message.split('\n')[0]!.slice(0, 90);
    if (toastedRef.current === firstLine) return;
    toastedRef.current = firstLine;
    toast.error(t('update.checkFailed', { message: firstLine }));
  }, [state]);

  const isVisible =
    !dismissed && (state.status === 'downloaded' || state.status === 'downloading');

  if (!isVisible) return null;

  const modifierClass =
    state.status === 'downloading'
      ? 'vlm-update-banner--downloading'
      : 'vlm-update-banner--downloaded';

  return (
    <div className={`vlm-update-banner ${modifierClass}`} role="status" aria-live="polite">
      {/* ── downloaded ── */}
      {state.status === 'downloaded' && (
        <>
          <span className="vlm-update-banner__message">
            {t('update.ready', { version: state.info.version })}
          </span>
          <div className="vlm-update-banner__actions">
            <button
              className="vlm-update-banner__btn vlm-update-banner__btn--primary"
              onClick={() => void window.api.updater.installNow()}
            >
              {t('update.installNow')}
            </button>
            <button
              className="vlm-update-banner__btn vlm-update-banner__btn--ghost"
              onClick={() => setDismissed(true)}
            >
              {t('chat.resumeDismiss')}
            </button>
          </div>
        </>
      )}

      {/* ── downloading ── */}
      {state.status === 'downloading' && (
        <>
          <span className="vlm-update-banner__message">
            {lastVersionRef.current
              ? t('update.downloadingV', { version: lastVersionRef.current })
              : t('update.downloading')}
          </span>
          <div className="vlm-update-banner__progress" aria-hidden="true">
            <div
              className="vlm-update-banner__progress-fill"
              style={{
                transform: `scaleX(${(state.progress.percent ?? 0) / 100})`,
              }}
            />
          </div>
        </>
      )}

    </div>
  );
}
