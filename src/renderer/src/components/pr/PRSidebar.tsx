/**
 * PrSidebar — Pull Request list pane for the Hub sidebar.
 *
 * Availability check first: if gh CLI is missing, renders an install prompt.
 * Otherwise fetches open PRs (limit 30) and renders a scrollable row list.
 *
 * Per-row: lazy-loads CI check state on mount via window.api.pr.checks()
 * and displays a color dot. Clicking a row expands a detail panel that
 * lazy-loads window.api.pr.view() for metadata and window.api.pr.diff()
 * on demand into a collapsible <pre>.
 *
 * CSS classes follow the vlm-pr-sidebar__* BEM namespace.
 * pr.comment is not surfaced here — it requires file/line context only
 * meaningful inside a diff review overlay, not a list pane.
 */

import {
  useEffect,
  useState,
  useCallback,
  useRef,
  type ReactElement,
} from 'react';
import { RefreshCw, GitPullRequest, ExternalLink } from 'lucide-react';
import { cn } from '@/lib/cn';
import { toast } from '@/lib/toast';
import type { GhPR } from '@shared/types';
import { t, type TranslationKey } from '@/i18n';

// ── Local types ───────────────────────────────────────────────────────────────

type ChecksState = 'ok' | 'pending' | 'fail' | 'none';

interface PrState {
  /** null = not yet checked; false = gh unavailable; true = available */
  available: boolean | null;
  prs: GhPR[];
  loading: boolean;
  error: string | null;
}

// ── Checks dot (lazy per-row mount) ──────────────────────────────────────────

function CheckDot({ prNumber }: { prNumber: number }): ReactElement {
  const [state, setState] = useState<ChecksState>('none');

  useEffect(() => {
    const api = window.api?.pr;
    if (!api?.checks) return;
    let cancelled = false;
    void api.checks(prNumber).then((checks) => {
      if (cancelled) return;
      if (checks.length === 0) { setState('none'); return; }
      const hasFail = checks.some(
        (c) => c.conclusion === 'failure' || c.conclusion === 'timed_out'
      );
      const hasPending = checks.some(
        (c) =>
          c.status === 'in_progress' ||
          c.status === 'queued' ||
          (c.conclusion === '' && c.status !== 'completed')
      );
      if (hasFail) setState('fail');
      else if (hasPending) setState('pending');
      else setState('ok');
    }).catch(() => { if (!cancelled) setState('none'); });
    return () => { cancelled = true; };
  }, [prNumber]);

  const label =
    state === 'ok'      ? t('prside.checksPassed')
    : state === 'fail'  ? t('prside.checksFailed')
    : state === 'pending' ? t('prside.checksPending')
    : t('prside.noChecks');

  return (
    <span
      aria-label={label}
      title={label}
      className={cn(
        'vlm-pr-sidebar__check-dot',
        state === 'ok'      && 'vlm-pr-sidebar__check-dot--ok',
        state === 'pending' && 'vlm-pr-sidebar__check-dot--pending',
        state === 'fail'    && 'vlm-pr-sidebar__check-dot--fail',
        (state === 'none')  && 'vlm-pr-sidebar__check-dot--none',
      )}
    />
  );
}

// ── Expanded detail panel ─────────────────────────────────────────────────────

function DetailPanel({ pr }: { pr: GhPR }): ReactElement {
  const [detail, setDetail] = useState<GhPR | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [diffText, setDiffText] = useState<string | null>(null);
  const [diffLoading, setDiffLoading] = useState(false);
  const [diffError, setDiffError] = useState(false);
  const [diffOpen, setDiffOpen] = useState(false);
  const fetched = useRef(false);

  // Fetch full PR detail exactly once.
  useEffect(() => {
    if (fetched.current) return;
    fetched.current = true;

    const api = window.api?.pr;
    if (!api?.view) { setDetail(pr); return; }

    setDetailLoading(true);
    void api.view(pr.number)
      .then((d) => { setDetail(d); setDetailLoading(false); })
      .catch(() => { setDetail(pr); setDetailLoading(false); });
  }, [pr]);

  const handleViewDiff = useCallback(async () => {
    // Already loaded — just toggle visibility.
    if (diffText !== null) { setDiffOpen((o) => !o); return; }
    const api = window.api?.pr;
    if (!api?.diff) return;
    setDiffLoading(true);
    setDiffError(false);
    try {
      const text = await api.diff(pr.number);
      setDiffText(text);
      setDiffOpen(true);
    } catch {
      setDiffError(true);
    } finally {
      setDiffLoading(false);
    }
  }, [diffText, pr.number]);

  const active = detail ?? pr;

  return (
    <div className="vlm-pr-sidebar__detail">
      {detailLoading && (
        <div className="vlm-pr-sidebar__detail-spinner" aria-label={t('common.loading')}>
          <span className="vlm-pr-sidebar__spinner" />
        </div>
      )}

      {!detailLoading && (
        <>
          <dl className="vlm-pr-sidebar__detail-meta">
            <div className="vlm-pr-sidebar__detail-row">
              <dt>{t('prside.author')}</dt>
              <dd>{active.author}</dd>
            </div>
            <div className="vlm-pr-sidebar__detail-row">
              <dt>{t('prside.branch')}</dt>
              <dd className="vlm-pr-sidebar__detail-mono">
                {active.headRef} → {active.baseRef}
              </dd>
            </div>
            <div className="vlm-pr-sidebar__detail-row">
              <dt>{t('prside.state')}</dt>
              <dd>{active.state}</dd>
            </div>
            {active.files !== undefined && active.files.length > 0 && (
              <div className="vlm-pr-sidebar__detail-row">
                <dt>{t('prside.changes')}</dt>
                <dd>
                  <span className="vlm-pr-sidebar__detail-add">
                    +{active.files.reduce((acc, f) => acc + f.additions, 0)}
                  </span>
                  {' / '}
                  <span className="vlm-pr-sidebar__detail-del">
                    -{active.files.reduce((acc, f) => acc + f.deletions, 0)}
                  </span>
                  {t('prside.inFiles', { count: active.files.length })}
                </dd>
              </div>
            )}
            {active.body && (
              <div className="vlm-pr-sidebar__detail-row vlm-pr-sidebar__detail-row--desc">
                <dt>{t('prside.description')}</dt>
                <dd>
                  {active.body.length > 260
                    ? active.body.slice(0, 260) + '…'
                    : active.body}
                </dd>
              </div>
            )}
          </dl>

          <button
            type="button"
            className="vlm-pr-sidebar__diff-btn"
            onClick={() => void handleViewDiff()}
            disabled={diffLoading}
          >
            {diffLoading ? (
              <><span className="vlm-pr-sidebar__spinner" /> {t('prside.loading')}</>
            ) : diffText !== null && diffOpen ? (
              t('prside.hideDiff')
            ) : (
              t('prside.viewDiff')
            )}
          </button>

          {diffError && (
            <p className="vlm-pr-sidebar__diff-error">{t('prside.diffError')}</p>
          )}

          {diffText !== null && diffOpen && (
            <pre className="vlm-pr-sidebar__diff-block" aria-label={t('prside.unifiedDiff')}>
              {diffText.split('\n').map((line, i) => (
                <span
                  key={i}
                  className={cn(
                    line.startsWith('+') && !line.startsWith('+++') && 'vlm-pr-sidebar__diff-line--add',
                    line.startsWith('-') && !line.startsWith('---') && 'vlm-pr-sidebar__diff-line--del',
                    line.startsWith('@@') && 'vlm-pr-sidebar__diff-line--hunk',
                  )}
                >
                  {line}{'\n'}
                </span>
              ))}
            </pre>
          )}
        </>
      )}
    </div>
  );
}

// ── Single PR row ─────────────────────────────────────────────────────────────

function openPrOnGitHub(pr: GhPR): void {
  try {
    window.open(pr.url, '_blank', 'noreferrer');
  } catch {
    toast.error(t('prside.openFailed', { n: pr.number }));
  }
}

function PrRow({ pr }: { pr: GhPR }): ReactElement {
  const [expanded, setExpanded] = useState(false);

  return (
    <div
      role="listitem"
      className={cn(
        'vlm-pr-sidebar__row',
        expanded && 'vlm-pr-sidebar__row--expanded',
      )}
    >
      <button
        type="button"
        className="vlm-pr-sidebar__row-btn"
        onClick={() => setExpanded((e) => !e)}
        aria-expanded={expanded}
      >
        <span className="vlm-pr-sidebar__row-number">#{pr.number}</span>
        <span className="vlm-pr-sidebar__row-title">{pr.title}</span>
        <button
          type="button"
          className="vlm-pr-sidebar__row-external-btn"
          title={t('prside.openOnGithub', { n: pr.number })}
          aria-label={t('prside.openOnGithub', { n: pr.number })}
          onClick={(e) => {
            e.stopPropagation();
            openPrOnGitHub(pr);
          }}
        >
          <ExternalLink size={12} aria-hidden="true" />
        </button>
        <CheckDot prNumber={pr.number} />
      </button>

      {expanded && <DetailPanel pr={pr} />}
    </div>
  );
}

// ── Empty / error states ──────────────────────────────────────────────────────

function EmptyView({
  available,
  error,
  onRetry,
}: {
  available: boolean | null;
  error: string | null;
  onRetry: () => void;
}): ReactElement {
  // Checking…
  if (available === null) {
    return (
      <div className="vlm-pr-sidebar__empty" aria-live="polite">
        <span className="vlm-pr-sidebar__spinner" />
      </div>
    );
  }

  // gh not installed.
  if (!available) {
    return (
      <div className="vlm-pr-sidebar__empty">
        <GitPullRequest className="vlm-pr-sidebar__empty-icon" aria-hidden="true" />
        <p className="vlm-pr-sidebar__empty-text">
          {t('prside.ghNotDetected')}{' '}
          <a
            href="https://cli.github.com"
            target="_blank"
            rel="noreferrer"
            className="vlm-pr-sidebar__empty-link"
          >
            gh
          </a>{' '}
          {t('prside.andRun')}{' '}
          <code className="vlm-pr-sidebar__empty-code">gh auth login</code>{' '}
          {t('prside.toUse')}
        </p>
      </div>
    );
  }

  // Fetch error.
  if (error) {
    return (
      <div className="vlm-pr-sidebar__empty">
        <p className="vlm-pr-sidebar__empty-text">
          {t('prside.loadFailed', { error })}
        </p>
        <button type="button" className="vlm-pr-sidebar__retry-btn" onClick={onRetry}>
          {t('prside.retry')}
        </button>
      </div>
    );
  }

  // Loaded, no open PRs.
  return (
    <div className="vlm-pr-sidebar__empty">
      <p className="vlm-pr-sidebar__empty-text">{t('prside.noOpen')}</p>
    </div>
  );
}

// ── PrSidebar ─────────────────────────────────────────────────────────────────

export function PrSidebar(): ReactElement {
  const [state, setState] = useState<PrState>({
    available: null,
    prs: [],
    loading: false,
    error: null,
  });

  const fetchPrs = useCallback(async () => {
    const api = window.api?.pr;
    if (!api?.list) return;
    setState((s) => ({ ...s, loading: true, error: null }));
    try {
      const prs = await api.list({ state: 'open', limit: 30 });
      setState((s) => ({ ...s, prs, loading: false }));
    } catch (err) {
      setState((s) => ({ ...s, loading: false, error: String(err) }));
    }
  }, []);

  const bootstrap = useCallback(async () => {
    const api = window.api?.pr;
    if (!api?.available) {
      setState((s) => ({ ...s, available: false }));
      return;
    }
    try {
      const ok = await api.available();
      setState((s) => ({ ...s, available: ok }));
      if (ok) await fetchPrs();
    } catch {
      setState((s) => ({ ...s, available: false }));
    }
  }, [fetchPrs]);

  // Run once on mount.
  useEffect(() => { void bootstrap(); }, [bootstrap]);

  const handleRefresh = useCallback(() => {
    if (state.available === false) void bootstrap();
    else void fetchPrs();
  }, [state.available, bootstrap, fetchPrs]);

  // `r` shortcut → refresh. Skipped when an input has focus (so typing
  // a search query elsewhere isn't hijacked) and when no PR panel is on
  // screen (we don't grab the key globally if the component is unmounted).
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent): void {
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      if (e.key !== 'r' && e.key !== 'R') return;
      const t = e.target;
      if (t instanceof HTMLElement) {
        if (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA') return;
        if (t.isContentEditable) return;
        if (t.closest('.monaco-editor')) return;
      }
      e.preventDefault();
      handleRefresh();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleRefresh]);

  // ── Filter pills ──────────────────────────────────────────────────────────
  // Local-only; resets when the panel remounts. PR list comes in already
  // narrowed to the workspace + state=open from gh, so filters compose on top.
  const [filter, setFilter] = useState<'all' | 'mine' | 'draft' | 'review'>('all');

  // Resolve the gh-authenticated login on mount and cache it. Null = gh not
  // installed / not signed in — in that case the "Mine" pill stays usable
  // but won't match anything, same as the prior placeholder behaviour.
  const [ghLogin, setGhLogin] = useState<string | null>(null);
  useEffect(() => {
    const api = window.api?.pr;
    if (!api?.currentUser) return;
    let cancelled = false;
    void api.currentUser().then((login) => {
      if (!cancelled) setGhLogin(login);
    }).catch(() => { /* leave null */ });
    return () => { cancelled = true; };
  }, []);

  const filteredPrs = state.prs.filter((pr) => {
    if (filter === 'all')    return true;
    if (filter === 'draft')  return pr.isDraft;
    if (filter === 'mine')   return !!ghLogin && pr.author === ghLogin;
    if (filter === 'review') return pr.reviewState === 'changes_requested' || pr.reviewState === 'commented';
    return true;
  });

  const showList = state.available === true && !state.error && filteredPrs.length > 0;
  const showEmpty =
    !state.loading &&
    (state.available !== true || !!state.error || filteredPrs.length === 0);

  return (
    <div className="vlm-pr-sidebar">
      {/* Header */}
      <div className="vlm-pr-sidebar__header">
        <span className="vlm-pr-sidebar__header-title">
          {t('prside.title')}
          {state.prs.length > 0 && (
            <span className="vlm-pr-sidebar__header-count">({state.prs.length})</span>
          )}
        </span>
        <button
          type="button"
          className="vlm-pr-sidebar__refresh-btn"
          onClick={handleRefresh}
          disabled={state.loading}
          aria-label={t('prside.refresh')}
          title={t('prside.refresh')}
        >
          <RefreshCw
            className={cn(
              'vlm-pr-sidebar__refresh-icon',
              state.loading && 'is-spinning',
            )}
            aria-hidden="true"
          />
        </button>
      </div>

      {/* Filter pills — visible when there's anything to filter */}
      {state.available === true && state.prs.length > 0 && (
        <div className="flex items-center gap-1 px-2 py-1.5">
          {(['all', 'draft', 'review', 'mine'] as const).map((opt) => {
            const isActive = filter === opt;
            return (
              <button
                key={opt}
                type="button"
                onClick={() => setFilter(opt)}
                className={cn(
                  'vlm-focus-ring vlm-press rounded px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.08em] transition-colors',
                  isActive
                    ? 'bg-bg-elevated text-text-primary'
                    : 'text-text-muted hover:text-text-secondary',
                )}
              >
                {t(`prside.filter_${opt}` as TranslationKey)}
              </button>
            );
          })}
          <span className="ml-auto font-mono text-[10px] tabular-nums text-text-muted">
            {filteredPrs.length} / {state.prs.length}
          </span>
        </div>
      )}

      {/* List body */}
      <div className="vlm-pr-sidebar__list" role="list" aria-label={t('prside.openList')}>
        {/* Loading spinner while first fetch runs */}
        {state.loading && state.prs.length === 0 && (
          <div className="vlm-pr-sidebar__empty" aria-live="polite">
            <span className="vlm-pr-sidebar__spinner" />
          </div>
        )}

        {showList && filteredPrs.map((pr) => (
          <PrRow key={pr.number} pr={pr} />
        ))}

        {showEmpty && (
          <EmptyView
            available={state.available}
            error={state.error}
            onRetry={handleRefresh}
          />
        )}
      </div>
    </div>
  );
}
