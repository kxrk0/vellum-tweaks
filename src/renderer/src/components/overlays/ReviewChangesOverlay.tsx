import { useCallback, useEffect, useState } from 'react';
import { X, GitCompareArrows, RefreshCw, GitCommitHorizontal, Rocket } from 'lucide-react';
import { useRegisterOverlay } from '@/stores/overlay-stack';
import { GitDiffText } from '../chat/GitDiffText';
import { toast } from '@/lib/toast';
import { t, useT } from '@/i18n';
import { useDialogFocus } from '@/hooks/useDialogFocus';
import { useRef } from 'react';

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
  const [commitMsg, setCommitMsg] = useState('');
  const [committing, setCommitting] = useState(false);
  const panelRef = useRef<HTMLDivElement | null>(null);
  useRegisterOverlay('review-changes', open);
  useDialogFocus(open, panelRef);

  const close = useCallback(() => {
    setOpen(false);
    setDiff(null);
    setCommitMsg('');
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

  // Stage everything and commit — the IPC handler runs the same secret gate
  // as the agent's git_commit tool, so a credential in the diff blocks here
  // too (surfaced as the thrown error's message).
  const commit = useCallback(async () => {
    const message = commitMsg.trim();
    if (!message || committing) return;
    setCommitting(true);
    try {
      const r = await window.api.git.commit({ message, addAll: true });
      toast.success(t('review.committed', { hash: r.hash.slice(0, 8), branch: r.branch }));
      setCommitMsg('');
      load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setCommitting(false);
    }
  }, [commitMsg, committing, load]);

  // Ship — commit everything (same secret gate), branch off main/master when
  // needed, push, and open a draft PR. One click from diff to reviewable PR.
  const [shipping, setShipping] = useState(false);
  const ship = useCallback(async () => {
    const message = commitMsg.trim();
    if (!message || shipping || committing) return;
    setShipping(true);
    try {
      const r = await window.api.pr.ship({ message });
      toast.success(t('review.shipped', { number: r.number, branch: r.branch }));
      setCommitMsg('');
      load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setShipping(false);
    }
  }, [commitMsg, shipping, committing, load]);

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
        ref={panelRef}
        className="vlm-filepeek-panel vlm-review-panel"
        role="dialog"
        aria-modal="true"
        aria-label={tt('review.ariaLabel')}
        tabIndex={-1}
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
        {diff !== null && diff.trim() !== '' && (
          <div className="flex items-center gap-2 border-t border-border-faint px-3 py-2">
            <input
              type="text"
              value={commitMsg}
              onChange={(e) => setCommitMsg(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  void commit();
                }
              }}
              placeholder={tt('review.commitPlaceholder')}
              spellCheck={false}
              disabled={committing}
              className="h-8 min-w-0 flex-1 rounded-md border border-border-faint bg-transparent px-2.5 font-mono text-[11.5px] text-text-secondary outline-none transition-colors focus:border-border-strong disabled:opacity-50"
              aria-label={tt('review.commitPlaceholder')}
            />
            <button
              type="button"
              onClick={() => void commit()}
              disabled={committing || !commitMsg.trim()}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-border-faint px-3 text-[11.5px] text-text-tertiary transition-colors hover:border-border-default hover:text-text-secondary disabled:opacity-40 disabled:cursor-not-allowed"
              title={tt('review.commitTitle')}
            >
              <GitCommitHorizontal size={13} strokeWidth={1.75} className={committing ? 'animate-pulse' : undefined} />
              {committing ? tt('review.committing') : tt('review.commit')}
            </button>
            <button
              type="button"
              onClick={() => void ship()}
              disabled={shipping || committing || !commitMsg.trim()}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-border-faint px-3 text-[11.5px] text-text-tertiary transition-colors hover:border-border-default hover:text-text-secondary disabled:opacity-40 disabled:cursor-not-allowed"
              title={tt('review.shipTitle')}
            >
              <Rocket size={13} strokeWidth={1.75} className={shipping ? 'animate-pulse' : undefined} />
              {shipping ? tt('review.shipping') : tt('review.ship')}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export function openReviewChanges(): void {
  window.dispatchEvent(new CustomEvent(REVIEW_CHANGES_EVENT));
}
