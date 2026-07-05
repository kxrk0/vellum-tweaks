import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useT } from '@/i18n';

/**
 * BrowserSnapshotPanel — the rail's browser tab: a passive view of the
 * hidden agent browser. Polls a JPEG snapshot every few seconds while the
 * tab is visible; shows the empty state when the agent has no session
 * (the snapshot IPC never spawns a window).
 */
export function BrowserSnapshotPanel() {
  const tt = useT();
  const [shot, setShot] = useState<{ base64: string; url: string } | null>(null);
  const [checked, setChecked] = useState(false);

  const refresh = useCallback(async (): Promise<void> => {
    try {
      setShot(await window.api.agentBrowser.snapshot());
    } catch {
      setShot(null);
    } finally {
      setChecked(true);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), 4000);
    return () => clearInterval(timer);
  }, [refresh]);

  if (!checked) return null;
  if (!shot) return <div className="vlm-rail-empty">{tt('rail.noBrowser')}</div>;

  return (
    <div className="vlm-rail-browser">
      <div className="vlm-rail-browser-url" title={shot.url}>
        <span className="min-w-0 flex-1 truncate">{shot.url}</span>
        <button
          type="button"
          className="vlm-rail-tab"
          onClick={() => void refresh()}
          aria-label={tt('rail.refresh')}
          title={tt('rail.refresh')}
        >
          <RefreshCw size={12} strokeWidth={1.75} />
        </button>
      </div>
      <img
        src={`data:image/jpeg;base64,${shot.base64}`}
        alt={shot.url}
        className="vlm-rail-browser-img"
      />
    </div>
  );
}
