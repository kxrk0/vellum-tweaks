import { useEffect } from 'react';
import { X } from 'lucide-react';
import { useUpdater } from '@/stores/updater';

/**
 * Floating update notification banner — mounts top-right (z-[150]).
 * Visible only when the updater state is actionable: available, downloading,
 * downloaded, or error. Idle / checking / not-available are silent.
 */
export function UpdateBanner() {
  const state = useUpdater((s) => s.state);
  const setState = useUpdater((s) => s.setState);
  const subscribe = useUpdater((s) => s.subscribe);

  useEffect(() => {
    const unsub = subscribe();
    return unsub;
  }, [subscribe]);

  const visible =
    state.status === 'available' ||
    state.status === 'downloading' ||
    state.status === 'downloaded' ||
    state.status === 'error';

  if (!visible) return null;

  const handleDownload = () => {
    void window.api.updater.download();
  };

  const handleInstall = () => {
    void window.api.updater.installNow();
  };

  const handleDismiss = () => {
    setState({ status: 'idle' });
  };

  return (
    <div
      className="fixed top-4 right-4 z-[150] flex items-center gap-3 rounded-[10px] px-[14px] py-[10px] text-sm"
      style={{
        background: 'var(--bg-elev)',
        border: '1px solid var(--border-faint)',
        boxShadow: '0 4px 16px rgba(0,0,0,0.4)',
        maxWidth: 360
      }}
    >
      {state.status === 'available' && (
        <>
          <span className="text-text-secondary">
            v{state.info.version} available
          </span>
          <span className="text-text-muted">·</span>
          <button
            onClick={handleDownload}
            className="text-text-primary font-medium hover:opacity-70 transition-opacity"
          >
            Download
          </button>
        </>
      )}

      {state.status === 'downloading' && (
        <div className="flex flex-col gap-1.5 w-full">
          <span className="text-text-secondary">
            Downloading… {Math.round(state.progress.percent)}%
          </span>
          <div
            className="h-[2px] rounded-full overflow-hidden"
            style={{ background: 'var(--border-faint)' }}
          >
            <div
              className="h-full rounded-full transition-all duration-300"
              style={{
                width: `${state.progress.percent}%`,
                background: '#ffffff'
              }}
            />
          </div>
        </div>
      )}

      {state.status === 'downloaded' && (
        <>
          <span className="text-text-secondary">Update ready</span>
          <span className="text-text-muted">·</span>
          <button
            onClick={handleInstall}
            className="text-text-primary font-medium hover:opacity-70 transition-opacity"
          >
            Restart
          </button>
        </>
      )}

      {state.status === 'error' && (
        <>
          <span className="text-text-secondary truncate">
            Update failed · {state.message}
          </span>
          <button
            onClick={handleDismiss}
            className="ml-auto shrink-0 text-text-muted hover:text-text-primary transition-colors"
            aria-label="Dismiss"
          >
            <X size={13} />
          </button>
        </>
      )}
    </div>
  );
}
