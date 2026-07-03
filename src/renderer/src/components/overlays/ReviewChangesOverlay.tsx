import { useCallback, useEffect, useState } from 'react';
import { X, GitCompareArrows, RefreshCw } from 'lucide-react';
import { useRegisterOverlay } from '@/stores/overlay-stack';
import { GitDiffText } from '../chat/GitDiffText';
import { toast } from '@/lib/toast';
import { t, useT } from '@/i18n';

/**
 * ReviewChangesOverlay — one place to read EVERYTHING the agent changed:
 * the full `git diff HEAD` of the workspace, colourised. Opens on the
 * vlm:review-changes event (TurnFooter's "Review changes" button). This is
 * the Cursor-style "review the agent's work as one diff" surface — the
 * per-card diffs stay for step-by-step reading; this answers "what is the
 * net state of my tree right now".
 */

export const REVIEW_CHANGES_EVENT = 'vlm:review-changes';

export function ReviewChangesOverlay() {
  const tt = useT();
  const [open, setOpen] = useState(false);
  const [diff, setDiff] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  useRegisterOverlay('review-changes', open);

  const close = useCallback(() => {
    setOpen(false);
    setDiff(null);
  }, []);

  const load = useCallback(() => {
    setLoading(true);
    window.api.git
      .getDiff()
      .then((d) => setDiff(d))
      .catch((err: unknown) => {
        toast.error(t('review.loadError', { message: err instanceof Error ? err.message : String(err) }));
        setDiff('');
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    function onOpen(): void {
      setOpen(true);
      load();
    }
    window.addEventListener(REVIEW_CHANGES_EVENT, onOpen);
    return () => window.removeEventListener(REVIEW_CHANGES_EVENT, onOpen);
  }, [load]);

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent): void {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close();
      }
    }
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, close]);

  if (!open) return null;

  return (
    <div className="vlm-filepeek-backdrop" onMouseDown={close} role="presentation">
      <div
        className="vlm-filepeek-panel vlm-review-panel"
        role="dialog"
        aria-label={tt('review.ariaLabel')}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="vlm-filepeek-header">
          <GitCompareArrows size={13} strokeWidth={1.75} className="vlm-filepeek-icon" />
          <span className="vlm-filepeek-path">{tt('review.title')}</span>
          <span className="vlm-filepeek-window">{tt('review.badge')}</span>
          <button
            type="button"
            className="vlm-filepeek-action"
            onClick={load}
            title={tt('common.refresh')}
            aria-label={tt('review.refreshAria')}
            disabled={loading}
          >
            <RefreshCw size={12} strokeWidth={2} className={loading ? 'animate-spin' : undefined} />
          </button>
          <button
            type="button"
            className="vlm-filepeek-action"
            onClick={close}
            title={tt('common.close')}
            aria-label={tt('review.closeAria')}
          >
            <X size={13} strokeWidth={2} />
          </button>
        </div>
        <div className="vlm-review-body">
          {loading && diff === null ? (
            <div className="vlm-review-empty">{tt('review.reading')}</div>
          ) : diff && diff.trim() ? (
            <GitDiffText text={diff} />
          ) : (
            <div className="vlm-review-empty">{tt('review.clean')}</div>
          )}
        </div>
      </div>
    </div>
  );
}

export function openReviewChanges(): void {
  window.dispatchEvent(new CustomEvent(REVIEW_CHANGES_EVENT));
}
