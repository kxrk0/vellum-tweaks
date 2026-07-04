import { useEffect, useRef } from 'react';
import { Download, Loader2, RefreshCw } from 'lucide-react';
import { useUpdater } from '@/stores/updater';
import { useT } from '@/i18n';
import { toast } from '@/lib/toast';

/**
 * Update affordance in the sidebar account row, left of the settings gear.
 *
 * Replaces the old top/bottom banner + toast. It owns the updater store
 * subscription (the banner used to) so an update found by the 30s background
 * check surfaces here immediately — the previous UI only rendered
 * downloaded/downloading, so an `available` state after an auto-check was
 * invisible and the user only saw updates via a manual /check-update.
 *
 * States: available → download · downloading → progress · downloaded →
 * restart-to-install. Hidden otherwise. Errors surface as one toast per
 * distinct message (an updater failure isn't worth a persistent surface).
 */
export function UpdateButton() {
  const tt = useT();
  const state = useUpdater((s) => s.state);
  const subscribe = useUpdater((s) => s.subscribe);

  useEffect(() => subscribe(), [subscribe]);

  const toasted = useRef<string | null>(null);
  useEffect(() => {
    if (state.status !== 'error') return;
    const first = state.message.split('\n')[0]!.slice(0, 90);
    if (toasted.current === first) return;
    toasted.current = first;
    toast.error(tt('update.checkFailed', { message: first }));
  }, [state, tt]);

  if (state.status === 'available') {
    return (
      <button
        type="button"
        className="vlm-hub-update-btn"
        onClick={() => void window.api.updater.download()}
        title={tt('update.availableTitle', { version: state.info.version })}
      >
        <Download className="h-[13px] w-[13px] shrink-0" strokeWidth={2} />
        <span>{tt('update.btn')}</span>
      </button>
    );
  }

  if (state.status === 'downloading') {
    const pct = Math.round(state.progress.percent ?? 0);
    return (
      <button
        type="button"
        className="vlm-hub-update-btn vlm-hub-update-btn--busy"
        disabled
        title={tt('update.downloading')}
      >
        <Loader2 className="h-[13px] w-[13px] shrink-0 animate-spin" strokeWidth={2} />
        <span>{pct}%</span>
      </button>
    );
  }

  if (state.status === 'downloaded') {
    return (
      <button
        type="button"
        className="vlm-hub-update-btn vlm-hub-update-btn--ready"
        onClick={() => void window.api.updater.installNow()}
        title={tt('update.ready', { version: state.info.version })}
      >
        <RefreshCw className="h-[13px] w-[13px] shrink-0" strokeWidth={2} />
        <span>{tt('update.btn')}</span>
      </button>
    );
  }

  return null;
}
