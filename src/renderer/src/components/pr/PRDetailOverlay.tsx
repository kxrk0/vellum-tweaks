import { useState, useEffect, useCallback, type ReactElement } from 'react';
import { FilePath } from '@/components/FilePath';
import {
  X, GitCommit, FileCode2, MessageSquare,
  Bot, Send, CheckCheck, AlertTriangle, Info,
  ExternalLink, ThumbsUp, MessageCircle, RotateCcw,
  CheckCircle2, XCircle, CircleDashed, MinusCircle, ListChecks
} from 'lucide-react';
import { cn } from '@/lib/cn';
import { usePR } from '@/stores/pr';
import type {
  GhPR, GhPRFile, GhPRReviewComment, AiReviewComment, SubagentSummary, GhCheckRun
} from '@shared/types';
import { sortChecks, checkDuration } from '@/lib/pr-checks';
import { t, type TranslationKey } from '@/i18n';

// Typed accessor for the contextBridge api — avoids importing the Electron
// preload directly in renderer code.
function getApi(): Window['api'] {
  return (window as Window & { api: Window['api'] }).api;
}

type DetailTab = 'reviews' | 'commits' | 'changes' | 'checks';

// ── Relative time ─────────────────────────────────────────────────────────────

function relativeTime(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return t('time.justNow');
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  return `${Math.floor(hrs / 24)}d`;
}

// ── File stat row ─────────────────────────────────────────────────────────────

interface FileRowProps {
  file: GhPRFile;
  onSelect: (path: string) => void;
  selected: boolean;
}

function FileRow({ file, onSelect, selected }: FileRowProps): ReactElement {
  const total = file.additions + file.deletions;
  const addPct = total > 0 ? (file.additions / total) * 100 : 0;

  return (
    <button
      type="button"
      className={cn(
        'vlm-pr-file-row group flex w-full items-center gap-2 rounded-sm px-3 py-1.5 text-left transition-colors',
        selected
          ? 'bg-bg-overlay text-text-primary'
          : 'text-text-secondary hover:bg-bg-elevated hover:text-text-primary'
      )}
      onClick={() => onSelect(file.path)}
    >
      <FileCode2 className="h-3.5 w-3.5 shrink-0 text-text-muted" />
      <FilePath path={file.path} className="min-w-0 flex-1 text-[12.5px]" />
      {/* Mini stat bar */}
      <div className="flex shrink-0 items-center gap-1.5">
        <span className="text-[11px] text-[var(--success)]">+{file.additions}</span>
        <span className="text-[11px] text-[var(--danger)]">-{file.deletions}</span>
        <div className="h-1.5 w-12 overflow-hidden rounded-full bg-bg-overlay">
          <div
            className="h-full rounded-full bg-[var(--success)]"
            style={{ width: `${addPct}%` }}
          />
        </div>
      </div>
    </button>
  );
}

// ── Review thread ─────────────────────────────────────────────────────────────

function ReviewThread({ comment }: { comment: GhPRReviewComment }): ReactElement {
  return (
    <div className="vlm-pr-thread flex flex-col gap-1.5 rounded-md border border-border-faint bg-bg-elevated p-3">
      <div className="flex items-center gap-1.5">
        <span className="text-[11.5px] font-medium text-text-primary">{comment.author}</span>
        {comment.path && (
          <>
            <span className="text-text-muted">·</span>
            <FilePath path={comment.path} className="text-[11px] text-text-muted" />
            {comment.line !== undefined && (
              <span className="shrink-0 text-[11px] text-text-muted">:{comment.line}</span>
            )}
          </>
        )}
        <span className="flex-1" />
        <span className="text-[11px] text-text-muted">{relativeTime(comment.createdAt)}</span>
      </div>
      <p className="text-[12.5px] leading-relaxed text-text-secondary">{comment.body}</p>
    </div>
  );
}

// ── AI Review comment ─────────────────────────────────────────────────────────

const SEVERITY_ICON = {
  error: AlertTriangle,
  warning: AlertTriangle,
  info: Info,
  suggestion: MessageCircle
} as const;

const SEVERITY_CLASS = {
  error: 'text-[var(--danger)]',
  warning: 'text-[var(--warning)]',
  info: 'text-text-secondary',
  suggestion: 'text-[var(--success)]'
} as const;

function AiCommentRow({ comment }: { comment: AiReviewComment }): ReactElement {
  const Icon = SEVERITY_ICON[comment.severity];
  return (
    <div className="flex gap-2.5 rounded-md border border-border-faint bg-bg-elevated p-3">
      <Icon className={cn('mt-0.5 h-3.5 w-3.5 shrink-0', SEVERITY_CLASS[comment.severity])} />
      <div className="min-w-0 flex-1">
        <div className="mb-1 flex items-center gap-1.5 text-[11px] text-text-muted">
          <FilePath path={comment.path} />
          <span>:{comment.line}</span>
        </div>
        <p className="text-[12.5px] leading-relaxed text-text-secondary">{comment.comment}</p>
      </div>
    </div>
  );
}

// ── AI Reviewer modal ─────────────────────────────────────────────────────────

interface AIReviewerModalProps {
  pr: GhPR;
  onClose: () => void;
}

function AIReviewerModal({ pr, onClose }: AIReviewerModalProps): ReactElement {
  const [phase, setPhase] = useState<'idle' | 'running' | 'done' | 'error'>('idle');
  const [comments, setComments] = useState<AiReviewComment[]>([]);
  const [errorMsg, setErrorMsg] = useState('');

  const run = useCallback(async () => {
    const api = getApi();
    if (!api?.pr?.diff) return;

    setPhase('running');
    setComments([]);
    setErrorMsg('');

    try {
      const diff: string = await api.pr.diff(pr.number);

      if (!api?.subagents || !api?.background) {
        throw new Error('Subagent API unavailable');
      }

      // We use background dispatch in reviewer mode — main handles the actual
      // subagent dispatch with reviewer persona.
      const prompt =
        `Review the following PR diff. For each issue, output a JSON object ` +
        `{"path":"...","line":N,"severity":"error|warning|info|suggestion","comment":"..."} on its own line. ` +
        `Be precise and terse.\n\nDiff:\n\`\`\`\n${diff}\n\`\`\``;

      const result: string = await new Promise<string>((resolve, reject) => {
        let settled = false;

        const unsub = api.subagents.onUpdate((summaries: SubagentSummary[]) => {
          const mine = summaries.find((s: SubagentSummary) => s.prompt === prompt);
          if (!mine) return;
          if (mine.status === 'completed') {
            settled = true;
            unsub();
            resolve(mine.result ?? '');
          }
          if (mine.status === 'error' || mine.status === 'aborted') {
            settled = true;
            unsub();
            reject(new Error(mine.error ?? 'Subagent failed'));
          }
        });

        // Kick off — fire and forget
        void api.background.dispatch({
          prompt,
          // The review instruction is in `prompt`; `reviewer` was a mode whose
          // only difference from `ask` was the adjective, and it is gone.
          mode: 'ask',
          isolate: false,
          autoPr: false
        }).catch((e: unknown) => {
          if (!settled) {
            unsub();
            reject(e);
          }
        });
      });

      // Parse JSON lines from result
      const parsed: AiReviewComment[] = [];
      for (const line of result.split('\n')) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('{')) continue;
        try {
          const obj = JSON.parse(trimmed) as Partial<AiReviewComment>;
          if (
            typeof obj.path === 'string' &&
            typeof obj.line === 'number' &&
            typeof obj.comment === 'string'
          ) {
            parsed.push({
              path: obj.path,
              line: obj.line,
              severity: obj.severity ?? 'suggestion',
              comment: obj.comment
            });
          }
        } catch {
          // skip malformed lines
        }
      }
      setComments(parsed);
      setPhase('done');
    } catch (err) {
      setErrorMsg(String(err));
      setPhase('error');
    }
  }, [pr.number]);

  const postAll = useCallback(async () => {
    const api = getApi();
    if (!api?.pr?.comment) return;
    for (const c of comments) {
      try {
        await api.pr.comment(pr.number, c.path, c.line, c.comment);
      } catch {
        // continue posting even if one fails
      }
    }
    onClose();
  }, [comments, pr.number, onClose]);

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center"
      style={{ background: 'rgba(0,0,0,0.72)' }}
    >
      <div className="vlm-surface-card flex max-h-[80vh] w-full max-w-2xl flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center gap-2 border-b border-border-faint px-4 py-3">
          <Bot className="h-4 w-4 text-text-secondary" />
          <span className="text-[13px] font-medium text-text-primary">{t('prdetail.aiReviewerFor', { n: pr.number })}</span>
          <span className="flex-1" />
          <button
            type="button"
            onClick={onClose}
            className="grid h-6 w-6 place-items-center rounded text-text-muted hover:bg-bg-elevated hover:text-text-primary"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4">
          {phase === 'idle' && (
            <div className="flex flex-col items-center gap-4 py-8 text-center">
              <Bot className="h-10 w-10 text-text-muted opacity-40" />
              <p className="max-w-xs text-[12.5px] leading-relaxed text-text-secondary">
                {t('prdetail.aiReviewerIntro')}
              </p>
              <button type="button" className="vlm-cta" onClick={() => void run()}>
                {t('prdetail.startReview')}
              </button>
            </div>
          )}

          {phase === 'running' && (
            <div className="flex flex-col items-center gap-3 py-8">
              <span className="h-5 w-5 animate-spin rounded-full border border-text-muted border-t-transparent" />
              <span className="text-[12px] text-text-muted">{t('prdetail.analysing')}</span>
            </div>
          )}

          {phase === 'error' && (
            <div className="flex flex-col items-center gap-3 py-8 text-center">
              <AlertTriangle className="h-6 w-6 text-[var(--warning)]" />
              <p className="max-w-sm text-[12px] text-text-muted">{errorMsg}</p>
              <button
                type="button"
                className="vlm-cta"
                onClick={() => void run()}
              >
                <RotateCcw className="h-3.5 w-3.5" /> {t('prside.retry')}
              </button>
            </div>
          )}

          {phase === 'done' && (
            <div className="flex flex-col gap-2">
              {comments.length === 0 ? (
                <div className="flex flex-col items-center gap-2 py-8 text-center">
                  <CheckCheck className="h-6 w-6 text-[var(--success)]" />
                  <p className="text-[12px] text-text-secondary">{t('prdetail.noIssues')}</p>
                </div>
              ) : (
                <>
                  <p className="mb-2 text-[11.5px] text-text-muted">
                    {t('prdetail.suggestedCount', { count: comments.length })}
                  </p>
                  {comments.map((c, i) => (
                    <AiCommentRow key={i} comment={c} />
                  ))}
                </>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        {phase === 'done' && comments.length > 0 && (
          <div className="flex items-center justify-end gap-2 border-t border-border-faint px-4 py-3">
            <button
              type="button"
              onClick={onClose}
              className="rounded px-3 py-1.5 text-[12.5px] text-text-secondary hover:text-text-primary"
            >
              {t('common.cancel')}
            </button>
            <button
              type="button"
              className="vlm-cta"
              onClick={() => void postAll()}
            >
              <Send className="h-3.5 w-3.5" />
              {t('prdetail.postAll', { count: comments.length })}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

// ── PR Detail Overlay ─────────────────────────────────────────────────────────

/**
 * One CI check.
 *
 * The icon IS the bucket — gh's own word for the state, so there is no second
 * opinion to disagree with it. A failed check links out, because the log is
 * the next thing anyone wants and it is not in this app.
 */
function CheckRow({ run }: { run: GhCheckRun }): ReactElement {
  const Icon =
    run.bucket === 'pass' ? CheckCircle2
    : run.bucket === 'fail' ? XCircle
    : run.bucket === 'pending' ? CircleDashed
    : MinusCircle;
  const tone =
    run.bucket === 'pass' ? 'text-[var(--success)]'
    : run.bucket === 'fail' ? 'text-[var(--danger)]'
    : run.bucket === 'pending' ? 'text-[var(--warning)]'
    : 'text-text-muted';
  const took = checkDuration(run);
  const body = (
    <>
      <Icon className={cn('mt-0.5 h-3.5 w-3.5 shrink-0', tone, run.bucket === 'pending' && 'animate-spin')} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-[12.5px] text-text-primary">{run.name}</p>
        {(run.workflow || run.description) && (
          <p className="mt-0.5 truncate text-[11px] text-text-muted">
            {[run.workflow, run.description].filter(Boolean).join(' · ')}
          </p>
        )}
      </div>
      {took && <span className="shrink-0 font-mono text-[11px] text-text-muted">{took}</span>}
    </>
  );
  return run.link ? (
    <a
      href={run.link}
      target="_blank"
      rel="noreferrer"
      className="flex items-start gap-3 rounded-md px-3 py-2 hover:bg-bg-elevated"
    >
      {body}
    </a>
  ) : (
    <div className="flex items-start gap-3 rounded-md px-3 py-2">{body}</div>
  );
}

export function PRDetailOverlay(): ReactElement | null {
  const activePrNumber = usePR((s) => s.activePrNumber);
  const prs = usePR((s) => s.prs);
  const setActivePr = usePR((s) => s.setActivePr);

  const [tab, setTab] = useState<DetailTab>('reviews');
  const [expandedFiles, setExpandedFiles] = useState<Set<string>>(new Set());
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [diffs, setDiffs] = useState<Record<string, string>>({});
  const [aiReviewerOpen, setAiReviewerOpen] = useState(false);
  const [prDetail, setPrDetail] = useState<GhPR | null>(null);
  const [checks, setChecks] = useState<GhCheckRun[] | null>(null);
  const [checksError, setChecksError] = useState('');
  const [loadingDetail, setLoadingDetail] = useState(false);

  const pr = prs.find((p) => p.number === activePrNumber) ?? null;

  // Checks are their own call and their own tab, so they load when asked for
  // and not before. A pull request with fifty checks should not cost anything
  // to open.
  useEffect(() => {
    setChecks(null);
    setChecksError('');
  }, [activePrNumber]);

  useEffect(() => {
    if (tab !== 'checks' || activePrNumber === null || checks !== null) return;
    let live = true;
    void getApi()
      .pr.checks(activePrNumber)
      .then((runs) => {
        if (live) setChecks(runs);
      })
      .catch((err: unknown) => {
        if (live) setChecksError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      live = false;
    };
  }, [tab, activePrNumber, checks]);

  // Fetch full PR detail (commits, files, review comments) on open.
  useEffect(() => {
    if (activePrNumber === null) {
      setPrDetail(null);
      return;
    }

    const api = getApi();
    if (!api?.pr?.view) {
      // No view endpoint — use what we have from the list.
      setPrDetail(pr);
      return;
    }

    setLoadingDetail(true);
    void api.pr.view(activePrNumber).then((detail: GhPR) => {
      setPrDetail(detail);
      setLoadingDetail(false);
    }).catch(() => {
      setPrDetail(pr);
      setLoadingDetail(false);
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activePrNumber]);

  const toggleFileExpand = useCallback((path: string) => {
    setExpandedFiles((prev) => {
      const next = new Set(prev);
      if (next.has(path)) {
        next.delete(path);
      } else {
        next.add(path);
      }
      return next;
    });
  }, []);

  const handleFileSelect = useCallback(async (path: string) => {
    setSelectedFile(path);
    toggleFileExpand(path);

    if (diffs[path] || !activePrNumber) return;

    const api = getApi();
    if (!api?.pr?.diff) return;

    try {
      const fullDiff: string = await api.pr.diff(activePrNumber);
      // Extract the hunk for this file from the full diff.
      const lines = fullDiff.split('\n');
      const start = lines.findIndex((l) => l.startsWith('diff --git') && l.includes(path));
      if (start < 0) return;
      let end = lines.length;
      for (let i = start + 1; i < lines.length; i++) {
        if ((lines[i] ?? '').startsWith('diff --git')) { end = i; break; }
      }
      setDiffs((prev) => ({ ...prev, [path]: lines.slice(start, end).join('\n') }));
    } catch {
      // swallow
    }
  }, [activePrNumber, diffs, toggleFileExpand]);

  const active = prDetail ?? pr;

  if (activePrNumber === null || !active) return null;

  return (
    <>
      <div className="vlm-pr-detail-overlay fixed inset-0 z-50 flex flex-col">
        {/* Header */}
        <div className="flex shrink-0 items-center gap-3 border-b border-border-faint bg-bg-surface px-4 py-3">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <span className="vlm-mono-caps text-text-muted">#{active.number}</span>
            <span
              className={cn(
                'vlm-pr-state-chip vlm-mono-caps',
                active.state === 'open' && 'is-open',
                active.state === 'merged' && 'is-merged',
                active.state === 'closed' && 'is-closed',
                active.state === 'draft' && 'is-draft'
              )}
            >
              {active.state}
            </span>
            <h2 className="min-w-0 flex-1 truncate text-[14px] font-semibold text-text-primary">
              {active.title}
            </h2>
          </div>

          {/* Actions */}
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              className="vlm-pr-action-btn"
              onClick={() => setAiReviewerOpen(true)}
              title={t('prdetail.aiReviewer')}
            >
              <Bot className="h-3.5 w-3.5" />
              <span>{t('prdetail.aiReview')}</span>
            </button>
            <a
              href={active.url}
              target="_blank"
              rel="noreferrer"
              className="vlm-pr-action-btn"
              title={t('prdetail.openBrowser')}
            >
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
            <button
              type="button"
              onClick={() => setActivePr(null)}
              className="grid h-7 w-7 place-items-center rounded text-text-muted hover:bg-bg-elevated hover:text-text-primary"
              aria-label={t('common.close')}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Tab strip */}
        <div className="vlm-pr-tab-strip flex shrink-0 border-b border-border-faint bg-bg-surface px-4">
          {(['reviews', 'commits', 'changes', 'checks'] as DetailTab[]).map((tb) => (
            <button
              key={tb}
              type="button"
              className={cn('vlm-pr-tab vlm-mono-caps', tab === tb && 'is-active')}
              onClick={() => setTab(tb)}
            >
              {tb === 'reviews' && <MessageSquare className="h-3 w-3" />}
              {tb === 'commits' && <GitCommit className="h-3 w-3" />}
              {tb === 'changes' && <FileCode2 className="h-3 w-3" />}
              {tb === 'checks' && <ListChecks className="h-3 w-3" />}
              {/* The rollup rides on every GhPR and was rendered nowhere, so
                  CI state was invisible until you opened the tab — and the
                  tab is the one thing that costs a call. */}
              {tb === 'checks' && active.checksState !== 'unknown' && (
                <span
                  className={cn(
                    'ml-1 h-1.5 w-1.5 rounded-full',
                    active.checksState === 'success' && 'bg-[var(--success)]',
                    active.checksState === 'failure' && 'bg-[var(--danger)]',
                    active.checksState === 'pending' && 'bg-[var(--warning)]',
                    active.checksState === 'neutral' && 'bg-[var(--text-muted)]'
                  )}
                  aria-hidden
                />
              )}
              {t(`prdetail.tab_${tb}` as TranslationKey)}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 overflow-y-auto bg-bg-base p-4">
          {loadingDetail && (
            <div className="flex items-center justify-center py-12">
              <span className="h-4 w-4 animate-spin rounded-full border border-text-muted border-t-transparent" />
            </div>
          )}

          {!loadingDetail && tab === 'reviews' && (
            <div className="mx-auto max-w-3xl space-y-3">
              {/* Review decision chips */}
              {/* Only the two states this chip can name. `!== 'none'` was true
                  for an undefined reviewState, which is what main used to send,
                  so every pull request announced "Changes requested". */}
              {(active.reviewState === 'approved' || active.reviewState === 'changes_requested') && (
                <div className={cn(
                  'mb-4 flex items-center gap-2 rounded-md border px-3 py-2 text-[12.5px]',
                  active.reviewState === 'approved'
                    ? 'border-[rgb(var(--success-rgb)/0.3)] bg-[rgb(var(--success-rgb)/0.05)] text-[var(--success)]'
                    : 'border-[rgb(var(--warning-rgb)/0.3)] bg-[rgb(var(--warning-rgb)/0.05)] text-[var(--warning)]'
                )}>
                  {active.reviewState === 'approved'
                    ? <><ThumbsUp className="h-3.5 w-3.5" /> {t('prdetail.approved')}</>
                    : <><AlertTriangle className="h-3.5 w-3.5" /> {t('prdetail.changesRequested')}</>
                  }
                </div>
              )}
              {(active.reviewComments ?? []).length === 0 ? (
                <div className="py-8 text-center text-[12px] text-text-muted">{t('prdetail.noComments')}</div>
              ) : (
                (active.reviewComments ?? []).map((c) => (
                  <ReviewThread key={c.id} comment={c} />
                ))
              )}
            </div>
          )}

          {!loadingDetail && tab === 'commits' && (
            <div className="mx-auto max-w-3xl space-y-1">
              {(active.commits ?? []).length === 0 ? (
                <div className="py-8 text-center text-[12px] text-text-muted">{t('prdetail.noCommits')}</div>
              ) : (
                (active.commits ?? []).map((c) => (
                  <div
                    key={c.sha}
                    className="flex items-start gap-3 rounded-md px-3 py-2 hover:bg-bg-elevated"
                  >
                    <GitCommit className="mt-0.5 h-3.5 w-3.5 shrink-0 text-text-muted" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[12.5px] text-text-primary">{c.message}</p>
                      <p className="mt-0.5 text-[11px] text-text-muted">
                        {c.author} · {relativeTime(c.authoredAt)}
                      </p>
                    </div>
                    <span className="shrink-0 font-mono text-[11px] text-text-muted">{c.shortSha}</span>
                  </div>
                ))
              )}
            </div>
          )}

          {tab === 'checks' && (
            <div className="mx-auto max-w-3xl space-y-1">
              {checksError ? (
                <div className="py-8 text-center text-[12px] text-[var(--danger)]">
                  {t('prdetail.checksUnreadable')}
                  <p className="mt-1 font-mono text-[11px] text-text-muted">{checksError}</p>
                </div>
              ) : checks === null ? (
                <div className="flex items-center justify-center py-12">
                  <span className="h-4 w-4 animate-spin rounded-full border border-text-muted border-t-transparent" />
                </div>
              ) : checks.length === 0 ? (
                <div className="py-8 text-center text-[12px] text-text-muted">
                  {t('prdetail.noChecks')}
                </div>
              ) : (
                sortChecks(checks).map((run) => <CheckRow key={run.name} run={run} />)
              )}
            </div>
          )}

          {!loadingDetail && tab === 'changes' && (
            <div className="mx-auto max-w-3xl space-y-1">
              {(active.files ?? []).length === 0 ? (
                <div className="py-8 text-center text-[12px] text-text-muted">{t('prdetail.noFiles')}</div>
              ) : (
                (active.files ?? []).map((f) => (
                  <div key={f.path}>
                    <FileRow
                      file={f}
                      onSelect={(path) => void handleFileSelect(path)}
                      selected={selectedFile === f.path}
                    />
                    {expandedFiles.has(f.path) && diffs[f.path] && (
                      <div className="mx-3 mb-2 overflow-x-auto rounded-md border border-border-faint bg-bg-surface font-mono text-[11.5px]">
                        <pre className="p-3 leading-relaxed">
                          {(diffs[f.path] ?? '').split('\n').map((line, i) => (
                            <div
                              key={i}
                              className={cn(
                                'px-1',
                                line.startsWith('+') && !line.startsWith('+++') && 'bg-[rgb(var(--success-rgb)/0.08)] text-[var(--success)]',
                                line.startsWith('-') && !line.startsWith('---') && 'bg-[rgb(var(--danger-rgb)/0.08)] text-[var(--danger)]',
                                line.startsWith('@@') && 'text-text-muted',
                              )}
                            >
                              {line}
                            </div>
                          ))}
                        </pre>
                      </div>
                    )}
                    {expandedFiles.has(f.path) && !diffs[f.path] && (
                      <div className="mx-3 mb-2 flex items-center gap-2 px-3 py-2 text-[11.5px] text-text-muted">
                        <span className="h-3 w-3 animate-spin rounded-full border border-text-muted border-t-transparent" />
                        {t('prdetail.loadingDiff')}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          )}
        </div>

        {/* Footer review actions */}
        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-border-faint bg-bg-surface px-4 py-2">
          <button type="button" className="vlm-pr-footer-btn" title={t('prdetail.comment')}>
            <MessageCircle className="h-3.5 w-3.5" />
            {t('prdetail.comment')}
          </button>
          <button type="button" className="vlm-pr-footer-btn is-changes" title={t('prdetail.requestChanges')}>
            <AlertTriangle className="h-3.5 w-3.5" />
            {t('prdetail.requestChanges')}
          </button>
          <button type="button" className="vlm-cta h-7 px-3 text-[12px]" title={t('prdetail.approve')}>
            <ThumbsUp className="h-3.5 w-3.5" />
            {t('prdetail.approve')}
          </button>
        </div>
      </div>

      {aiReviewerOpen && (
        <AIReviewerModal pr={active} onClose={() => setAiReviewerOpen(false)} />
      )}
    </>
  );
}
