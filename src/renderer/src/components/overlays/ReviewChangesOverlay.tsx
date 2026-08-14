import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { X, GitCompareArrows, RefreshCw, GitCommitHorizontal, Rocket, ChevronRight, CircleDot, MessageSquarePlus } from 'lucide-react';
import { useRegisterOverlay } from '@/stores/overlay-stack';
import { GitDiffText, type DiffNote, type DiffReviewNotes } from '../chat/GitDiffText';
import { buildReviewMessage } from '@/lib/review-notes';
import { useChat } from '@/stores/chat';
import { host } from '@/lib/host';
import { splitDiffByFile, diffForFiles, statsForFiles } from '@/lib/diff-split';
import { toast } from '@/lib/toast';
import { t, useT } from '@/i18n';
import { useDialogFocus } from '@/hooks/useDialogFocus';
import type { IntentGroupResult } from '@shared/types';

/**
 * ReviewChangesOverlay — one place to read EVERYTHING the agent changed.
 * Two views over the same `git diff HEAD`:
 *   - Intent view (default): the diff clustered by PURPOSE via the fast
 *     model — "error handling added (3 files)" instead of 12 file diffs.
 *     Load-bearing groups sort first; low model-confidence is flagged so
 *     the reviewer's eyes go where the agent was least sure.
 *   - Raw view: the classic full colourised diff.
 * Grouping is best-effort: no key / model failure / clean tree → the raw
 * view is all there is, and review never breaks on this feature.
 */

export const REVIEW_CHANGES_EVENT = 'vlm:review-changes';

type GroupState = { status: 'loading' } | { status: 'ready'; result: IntentGroupResult } | { status: 'unavailable' };

function ConfidenceMark({ level }: { level: 'high' | 'medium' | 'low' }) {
  const tt = useT();
  if (level !== 'low') return null;
  return <span className="vlm-intent-low-badge">{tt('review.lowConfidence')}</span>;
}

function IntentGroupCard({
  index,
  thesis,
  kind,
  files,
  loadBearing,
  confidence,
  blocks,
  review,
}: {
  index: number;
  thesis: string;
  kind: string;
  files: string[];
  loadBearing: boolean;
  confidence: 'high' | 'medium' | 'low';
  blocks: ReturnType<typeof splitDiffByFile>;
  review: DiffReviewNotes;
}) {
  const tt = useT();
  // Load-bearing groups open pre-expanded — they are why the reviewer is here.
  const [open, setOpen] = useState(loadBearing);
  const stats = useMemo(() => statsForFiles(blocks, files), [blocks, files]);
  const groupDiff = useMemo(() => (open ? diffForFiles(blocks, files) : ''), [open, blocks, files]);

  return (
    <div
      className={`vlm-intent-card vlm-intent-card--${confidence}`}
      style={{ animationDelay: `${Math.min(index, 6) * 70}ms` }}
    >
      <button type="button" className="vlm-intent-head" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <ChevronRight
          size={12}
          className={`shrink-0 text-[var(--text-muted)] transition-transform duration-150 motion-reduce:transition-none ${open ? 'rotate-90' : ''}`}
          aria-hidden
        />
        <span className="vlm-intent-kind">{kind}</span>
        {loadBearing && (
          <span className="vlm-intent-core" title={tt('review.coreTitle')}>
            <CircleDot size={10} strokeWidth={2.25} aria-hidden />
            {tt('review.coreBadge')}
          </span>
        )}
        <span className="vlm-intent-thesis">{thesis}</span>
        <ConfidenceMark level={confidence} />
        <span className="vlm-intent-stats">
          {tt('review.fileCount', { count: files.length })}
          <span className="vlm-changes-plus">+{stats.added}</span>
          <span className="vlm-changes-minus">−{stats.removed}</span>
        </span>
      </button>
      {!open && (
        <div className="vlm-intent-files" aria-hidden>
          {files.slice(0, 4).map((f) => (
            <span key={f} className="vlm-truncate-left vlm-intent-file">{f}</span>
          ))}
          {files.length > 4 && <span className="vlm-intent-file-more">+{files.length - 4}</span>}
        </div>
      )}
      {open && (groupDiff ? <GitDiffText text={groupDiff} review={review} /> : (
        <div className="vlm-review-empty">{tt('review.groupDiffMissing')}</div>
      ))}
    </div>
  );
}

export function ReviewChangesOverlay() {
  const tt = useT();
  const [open, setOpen] = useState(false);
  const [diff, setDiff] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [groupState, setGroupState] = useState<GroupState>({ status: 'loading' });
  const [view, setView] = useState<'intent' | 'raw'>('intent');
  const [commitMsg, setCommitMsg] = useState('');
  const [committing, setCommitting] = useState(false);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const loadSeq = useRef(0);
  useRegisterOverlay('review-changes', open);
  useDialogFocus(open, panelRef);

  // Line-anchored review notes, keyed file:±line so a refresh keeps them
  // attached to the code they were written about.
  const [notes, setNotes] = useState<ReadonlyMap<string, DiffNote>>(new Map());

  const close = useCallback(() => {
    setOpen(false);
    setDiff(null);
    setCommitMsg('');
    setNotes(new Map());
    setGroupState({ status: 'loading' });
  }, []);

  const review = useMemo<DiffReviewNotes>(
    () => ({
      notes,
      onSave: (key, note) => setNotes((prev) => new Map(prev).set(key, note)),
      onRemove: (key) =>
        setNotes((prev) => {
          const next = new Map(prev);
          next.delete(key);
          return next;
        })
    }),
    [notes]
  );

  // Hand the notes to the agent as one review. While a turn is running they
  // join the steering queue instead of racing it.
  const sendNotes = useCallback(() => {
    const message = buildReviewMessage([...notes.values()]);
    if (!message) return;
    if (useChat.getState().busy) {
      void window.api.chat.queueUserMessage(message).then(({ queued }) => {
        toast.success(queued ? t('review.notesQueued') : t('review.notesSent'));
      });
    } else {
      useChat.getState().appendUserTurn(message);
      host.send({ type: 'send-message', text: message });
      toast.success(t('review.notesSent'));
    }
    setNotes(new Map());
    close();
  }, [notes, close]);

  const load = useCallback(() => {
    const seq = ++loadSeq.current;
    setLoading(true);
    window.api.git
      .getDiff()
      .then((d) => { if (seq === loadSeq.current) setDiff(d); })
      .catch((err: unknown) => {
        toast.error(t('review.loadError', { message: err instanceof Error ? err.message : String(err) }));
        if (seq === loadSeq.current) setDiff('');
      })
      .finally(() => { if (seq === loadSeq.current) setLoading(false); });

    // Grouping runs in parallel and never blocks the diff. Null = fall back.
    setGroupState({ status: 'loading' });
    window.api.git
      .groupDiffByIntent()
      .then((result) => {
        if (seq !== loadSeq.current) return;
        setGroupState(result && result.groups.length > 0 ? { status: 'ready', result } : { status: 'unavailable' });
      })
      .catch(() => { if (seq === loadSeq.current) setGroupState({ status: 'unavailable' }); });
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

  const blocks = useMemo(() => splitDiffByFile(diff ?? ''), [diff]);
  const hasDiff = Boolean(diff && diff.trim());
  const intentReady = groupState.status === 'ready';
  const showIntent = view === 'intent' && hasDiff;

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
          {hasDiff && (
            <div className="vlm-intent-toggle" role="tablist" aria-label={tt('review.viewToggleAria')}>
              <button
                type="button"
                role="tab"
                aria-selected={view === 'intent'}
                className={`vlm-intent-toggle-btn ${view === 'intent' ? 'is-active' : ''}`}
                onClick={() => setView('intent')}
              >
                {tt('review.viewIntent')}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={view === 'raw'}
                className={`vlm-intent-toggle-btn ${view === 'raw' ? 'is-active' : ''}`}
                onClick={() => setView('raw')}
              >
                {tt('review.viewRaw')}
              </button>
            </div>
          )}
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
          ) : !hasDiff ? (
            <div className="vlm-review-empty">{tt('review.clean')}</div>
          ) : showIntent ? (
            intentReady ? (
              <div className="vlm-intent-list">
                {groupState.result.truncated && (
                  <div className="vlm-intent-note">{tt('review.truncatedNote')}</div>
                )}
                {groupState.result.groups.map((g, i) => (
                  <IntentGroupCard
                    key={`${g.thesis}-${i}`}
                    index={i}
                    thesis={g.thesis}
                    kind={g.kind}
                    files={g.files}
                    loadBearing={g.loadBearing}
                    confidence={g.confidence}
                    blocks={blocks}
                    review={review}
                  />
                ))}
              </div>
            ) : groupState.status === 'loading' ? (
              <div className="vlm-review-empty">{tt('review.grouping')}</div>
            ) : (
              <>
                <div className="vlm-intent-note">{tt('review.groupingUnavailable')}</div>
                <GitDiffText text={diff!} review={review} />
              </>
            )
          ) : (
            <GitDiffText text={diff!} review={review} />
          )}
        </div>
        {hasDiff && notes.size > 0 && (
          <div className="vlm-review-notes-bar">
            <MessageSquarePlus size={12} strokeWidth={1.75} className="shrink-0 text-[var(--text-muted)]" />
            <span className="vlm-review-notes-count">{tt('review.noteCount', { count: notes.size })}</span>
            <button type="button" className="vlm-review-notes-clear" onClick={() => setNotes(new Map())}>
              {tt('review.clearNotes')}
            </button>
            <button type="button" className="vlm-review-notes-send" onClick={sendNotes}>
              {tt('review.sendNotes')}
            </button>
          </div>
        )}
        {hasDiff && (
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
