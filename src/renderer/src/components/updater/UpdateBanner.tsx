import { useEffect, useRef, useState } from 'react';
import { useUpdater } from '@/stores/updater';

/**
 * Sticky top-of-window update banner.
 *
 * Three variants driven by UpdateState.status:
 *   - "downloaded"  → version info + Install Now + Dismiss
 *   - "downloading" → progress bar + version (if known from prior "available")
 *   - "error"       → red-tinted message + Retry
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

  const isVisible =
    !dismissed &&
    (state.status === 'downloaded' ||
      state.status === 'downloading' ||
      state.status === 'error');

  if (!isVisible) return null;

  const modifierClass =
    state.status === 'downloading'
      ? 'vlm-update-banner--downloading'
      : state.status === 'downloaded'
        ? 'vlm-update-banner--downloaded'
        : 'vlm-update-banner--error';

  return (
    <div className={`vlm-update-banner ${modifierClass}`} role="status" aria-live="polite">
      {/* ── downloaded ── */}
      {state.status === 'downloaded' && (
        <>
          <span className="vlm-update-banner__message">
            Update v{state.info.version} ready — restart to install
          </span>
          <div className="vlm-update-banner__actions">
            <button
              className="vlm-update-banner__btn vlm-update-banner__btn--primary"
              onClick={() => void window.api.updater.installNow()}
            >
              Install now
            </button>
            <button
              className="vlm-update-banner__btn vlm-update-banner__btn--ghost"
              onClick={() => setDismissed(true)}
            >
              Dismiss
            </button>
          </div>
        </>
      )}

      {/* ── downloading ── */}
      {state.status === 'downloading' && (
        <>
          <span className="vlm-update-banner__message">
            {lastVersionRef.current
              ? `Downloading v${lastVersionRef.current}…`
              : 'Downloading update…'}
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

      {/* ── error ── */}
      {state.status === 'error' && (
        <>
          <span className="vlm-update-banner__message">
            Update check failed: {state.message}
          </span>
          <div className="vlm-update-banner__actions">
            <button
              className="vlm-update-banner__btn vlm-update-banner__btn--ghost"
              onClick={() => void window.api.updater.check()}
            >
              Retry
            </button>
          </div>
        </>
      )}
    </div>
  );
}
