import { useEffect, type ReactElement } from 'react';
import { RefreshCw, GitPullRequest, ExternalLink, CheckCircle2, XCircle, Clock, GitMerge } from 'lucide-react';
import { cn } from '@/lib/cn';
import { usePR } from '@/stores/pr';
import type { GhPR, GhPRState, GhCheckState } from '@shared/types';

// ── Relative time helper ──────────────────────────────────────────────────────

function relativeTime(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return `${days}d ago`;
  return `${Math.floor(days / 30)}mo ago`;
}

// ── State chip ────────────────────────────────────────────────────────────────

function StateChip({ state }: { state: GhPRState }): ReactElement {
  return (
    <span
      className={cn(
        'vlm-pr-state-chip vlm-mono-caps shrink-0',
        state === 'open' && 'is-open',
        state === 'merged' && 'is-merged',
        state === 'closed' && 'is-closed',
        state === 'draft' && 'is-draft'
      )}
    >
      {state === 'merged' ? 'merged' : state}
    </span>
  );
}

// ── Checks dot ────────────────────────────────────────────────────────────────

function ChecksDot({ state }: { state: GhCheckState }): ReactElement {
  const label = {
    success: 'checks passed',
    failure: 'checks failed',
    pending: 'checks pending',
    neutral: 'checks neutral',
    unknown: 'no checks'
  }[state] ?? 'unknown';

  return (
    <span
      aria-label={label}
      title={label}
      className={cn(
        'vlm-pr-checks-dot shrink-0',
        state === 'success' && 'is-success',
        state === 'failure' && 'is-failure',
        state === 'pending' && 'is-pending',
      )}
    >
      {state === 'success' && <CheckCircle2 className="h-3 w-3" />}
      {state === 'failure' && <XCircle className="h-3 w-3" />}
      {state === 'pending' && <Clock className="h-3 w-3" />}
      {(state === 'neutral' || state === 'unknown') && <span className="h-1.5 w-1.5 rounded-full bg-current" />}
    </span>
  );
}

// ── Author avatar (placeholder initial) ──────────────────────────────────────

function AuthorAvatar({ name }: { name: string }): ReactElement {
  const initial = name.charAt(0).toUpperCase();
  return (
    <span className="vlm-pr-avatar" aria-label={name} title={name}>
      {initial}
    </span>
  );
}

// ── PR Card ───────────────────────────────────────────────────────────────────

interface PRCardProps {
  pr: GhPR;
  active: boolean;
  onSelect: (n: number) => void;
}

function PRCard({ pr, active, onSelect }: PRCardProps): ReactElement {
  const handleOpenBrowser = (e: React.MouseEvent): void => {
    e.stopPropagation();
    // Electron shell.openExternal via window.open or api bridge
    window.open(pr.url, '_blank');
  };

  return (
    <button
      type="button"
      className={cn('vlm-pr-card group', active && 'is-active')}
      onClick={() => onSelect(pr.number)}
    >
      {/* Top row: number + state + checks */}
      <div className="flex items-center gap-1.5 overflow-hidden">
        <span className="vlm-mono-caps shrink-0 text-text-muted">#{pr.number}</span>
        <StateChip state={pr.state} />
        <ChecksDot state={pr.checksState} />
        <span className="flex-1" />
        {/* Reviewer state */}
        {pr.reviewState === 'approved' && (
          <span className="vlm-pr-review-chip is-approved vlm-mono-caps">approved</span>
        )}
        {pr.reviewState === 'changes_requested' && (
          <span className="vlm-pr-review-chip is-changes vlm-mono-caps">changes</span>
        )}
        {/* Open in browser on hover */}
        <button
          type="button"
          className="vlm-pr-ext-btn opacity-0 transition-opacity group-hover:opacity-100"
          onClick={handleOpenBrowser}
          aria-label="Open in browser"
          title="Open in browser"
        >
          <ExternalLink className="h-3 w-3" />
        </button>
      </div>

      {/* PR title */}
      <div className="mt-1 truncate text-left text-[12.5px] leading-tight text-text-primary">
        {pr.title}
      </div>

      {/* Bottom row: author + time */}
      <div className="mt-1.5 flex items-center gap-1.5">
        <AuthorAvatar name={pr.author} />
        <span className="truncate text-[11px] text-text-muted">{pr.author}</span>
        <span className="flex-1" />
        <span className="shrink-0 text-[10.5px] text-text-muted">{relativeTime(pr.updatedAt)}</span>
      </div>
    </button>
  );
}

// ── Empty state ───────────────────────────────────────────────────────────────

function EmptyState({ available }: { available: boolean | null }): ReactElement {
  if (available === false) {
    return (
      <div className="flex flex-col items-center gap-3 px-5 py-10 text-center">
        <GitPullRequest className="h-8 w-8 text-text-muted opacity-40" />
        <p className="text-[12px] leading-relaxed text-text-muted">
          Install the{' '}
          <a
            href="https://cli.github.com"
            target="_blank"
            rel="noreferrer"
            className="text-text-secondary underline underline-offset-2 hover:text-text-primary"
          >
            GitHub CLI (gh)
          </a>{' '}
          and authenticate with{' '}
          <code className="rounded bg-bg-overlay px-1 py-px font-mono text-[11px]">gh auth login</code>{' '}
          to use Pull Requests.
        </p>
      </div>
    );
  }

  if (available === null) {
    return (
      <div className="flex items-center justify-center py-10">
        <span className="h-4 w-4 animate-spin rounded-full border border-text-muted border-t-transparent" />
      </div>
    );
  }

  return (
    <div className="px-4 py-10 text-center text-[12px] text-text-muted">
      No pull requests found.
    </div>
  );
}

// ── PRSidebar ─────────────────────────────────────────────────────────────────

export function PRSidebar(): ReactElement {
  const available = usePR((s) => s.available);
  const prs = usePR((s) => s.prs);
  const loading = usePR((s) => s.loading);
  const activePrNumber = usePR((s) => s.activePrNumber);
  const bootstrap = usePR((s) => s.bootstrap);
  const refresh = usePR((s) => s.refresh);
  const setActivePr = usePR((s) => s.setActivePr);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  return (
    <div className="vlm-pr-sidebar flex h-full flex-col overflow-hidden bg-bg-surface">
      {/* Header */}
      <div className="flex h-9 shrink-0 items-center border-b border-border-faint px-3">
        <span className="vlm-mono-caps flex-1 text-text-muted">
          Pull Requests
          {prs.length > 0 && (
            <span className="ml-1.5 text-text-tertiary">({prs.length})</span>
          )}
        </span>
        <button
          type="button"
          onClick={() => void refresh()}
          aria-label="Refresh pull requests"
          className="grid h-5 w-5 place-items-center rounded text-text-muted transition-colors hover:bg-bg-elevated hover:text-text-primary"
          disabled={loading}
        >
          <RefreshCw className={cn('h-3 w-3', loading && 'animate-spin')} />
        </button>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto">
        {prs.length === 0 ? (
          <EmptyState available={available} />
        ) : (
          <div className="flex flex-col gap-px p-2">
            {prs.map((pr) => (
              <PRCard
                key={pr.number}
                pr={pr}
                active={activePrNumber === pr.number}
                onSelect={setActivePr}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
