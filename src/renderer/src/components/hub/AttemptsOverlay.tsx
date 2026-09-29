import { useEffect, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { useBackground } from '@/stores/background';
import { toast } from '@/lib/toast';
import { unwrapIpcError } from '@/lib/ipc-error';
import { confirmMergeAgainstCheck, taskCheckSentence } from '@/lib/task-check';
import { attemptsSettled, keptAttempt, parseShortstat } from '@/lib/attempts';
import { pluralKey, useT } from '@/i18n';
import type { TranslationKey } from '@/i18n/en';
import { TaskCheckMark } from './TaskCheckMark';
import type { BackgroundTaskSummary } from '@shared/types';

/**
 * AttemptsOverlay — N attempts at one brief, side by side. Each lane answers
 * the questions a choice is made on: which model, did it finish, what did the
 * project's checks say, how big is the change, and what did it say it did.
 * Keep merges that lane and sets the others aside (worktree and branch gone).
 * Keep waits until every lane has settled, so no lane loses by being slow.
 */

const STATUS_KEY: Record<BackgroundTaskSummary['status'], TranslationKey> = {
  pending: 'attempts.status.pending',
  running: 'attempts.status.running',
  completed: 'attempts.status.completed',
  failed: 'attempts.status.failed',
  aborted: 'attempts.status.aborted',
};

function dotColor(status: BackgroundTaskSummary['status']): string {
  if (status === 'running' || status === 'pending') return 'var(--warning)';
  if (status === 'failed') return 'var(--danger)';
  if (status === 'completed') return 'var(--text-primary)';
  return 'var(--text-muted)';
}

function elapsed(t: BackgroundTaskSummary): string {
  const start = t.startedAt ?? t.createdAt;
  const secs = Math.max(0, Math.round(((t.endedAt ?? Date.now()) - start) / 1000));
  return secs < 60 ? `${secs}s` : `${Math.floor(secs / 60)}m${secs % 60 ? ` ${secs % 60}s` : ''}`;
}

export function AttemptsOverlay({
  group,
  onClose,
  onViewDiff,
}: {
  group: string;
  onClose: () => void;
  onViewDiff: (task: BackgroundTaskSummary) => void;
}) {
  const tt = useT();
  const tasks = useBackground((s) => s.tasks);
  const lanes = useMemo(
    () => tasks.filter((t) => t.attemptGroup === group).sort((a, b) => a.createdAt - b.createdAt),
    [tasks, group]
  );
  const [stats, setStats] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  // Merged in this sitting while a loser could not be set aside yet: the
  // kept lane is known before the store can derive it.
  const [mergedId, setMergedId] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // A finished lane's size, asked once per lane; a failure leaves the lane
  // without a size rather than guessing one.
  const finishedIds = lanes
    .filter((t) => t.status === 'completed' && t.branch && !t.discarded)
    .map((t) => t.id)
    .join(',');
  useEffect(() => {
    for (const id of finishedIds.split(',').filter(Boolean)) {
      if (stats[id] !== undefined) continue;
      window.api.background
        .diff(id)
        .then((d) => setStats((s) => ({ ...s, [id]: d.shortstat })))
        .catch((err) => toast.error(unwrapIpcError(err)));
    }
    // `stats` is read to skip lanes already asked; re-asking on its change would loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [finishedIds]);

  if (lanes.length === 0) return null;
  const settled = attemptsSettled(lanes);
  const keptId = keptAttempt(lanes)?.id ?? mergedId;
  const brief = lanes[0]!.prompt;

  const setAside = async (others: BackgroundTaskSummary[]): Promise<void> => {
    const results = await Promise.allSettled(others.map((t) => window.api.background.discard(t.id)));
    const failed = results.flatMap((r, i) => (r.status === 'rejected' ? [[others[i]!, r.reason] as const] : []));
    if (failed.length > 0) {
      toast.error(
        tt('attempts.setAsideFailed', {
          ids: failed.map(([t]) => t.id.slice(0, 8)).join(', '),
          why: unwrapIpcError(failed[0]![1]),
        })
      );
    }
  };

  const keep = async (winner: BackgroundTaskSummary): Promise<void> => {
    if (!(await confirmMergeAgainstCheck(winner.check))) return;
    setBusy(true);
    try {
      await window.api.background.merge(winner.id);
      setMergedId(winner.id);
      await setAside(lanes.filter((t) => t.id !== winner.id && !t.discarded));
      toast.success(tt('attempts.kept', { branch: winner.branch ?? winner.id.slice(0, 8) }));
    } catch (err) {
      toast.error(unwrapIpcError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div role="dialog" aria-modal="true" aria-labelledby="vlm-attempts-title" className="vlm-attempts-panel">
        <div className="vlm-attempts-head">
          <div className="min-w-0 flex-1">
            <h2 id="vlm-attempts-title" className="vlm-attempts-brief" title={brief}>
              {brief}
            </h2>
            <p className="vlm-attempts-sub">{tt('attempts.count', { count: lanes.length })}</p>
          </div>
          <button type="button" onClick={onClose} className="vlm-mcp-icon-btn" aria-label={tt('hub.taskDiffClose')}>
            <X size={14} aria-hidden />
          </button>
        </div>
        <div className="vlm-attempts-lanes" style={{ ['--lanes' as string]: lanes.length }}>
          {lanes.map((t) => {
            const isKept = keptId === t.id;
            const stat = stats[t.id] !== undefined ? parseShortstat(stats[t.id]!) : null;
            const summary = t.status === 'failed' ? t.error : (t.recentOutput ?? []).at(-1);
            // Only a finished lane can be kept; while others run it is shown,
            // disabled, so the choice it waits for is visible.
            const keepable = t.status === 'completed' && !!t.branch;
            return (
              <section
                key={t.id}
                className={`vlm-attempts-lane${isKept ? ' is-kept' : ''}${t.discarded ? ' is-set-aside' : ''}`}
                aria-label={t.model ?? tt('attempts.ownModel')}
              >
                <div className="vlm-attempts-model">{t.model ?? tt('attempts.ownModel')}</div>
                <div className="vlm-attempts-status">
                  <span
                    aria-hidden
                    className={`vlm-attempts-dot${t.status === 'running' ? ' animate-pulse' : ''}`}
                    style={{ background: dotColor(t.status) }}
                  />
                  <span>
                    {isKept
                      ? tt('attempts.keptLabel')
                      : t.discarded
                        ? tt('attempts.setAsideLabel')
                        : tt(STATUS_KEY[t.status])}
                  </span>
                  <span className="vlm-attempts-time">{elapsed(t)}</span>
                </div>
                {t.check && (
                  <div className={`vlm-task-check-line is-${t.check.status}`}>
                    <TaskCheckMark check={t.check} />
                    <span>{taskCheckSentence(t.check)}</span>
                  </div>
                )}
                {stat ? (
                  <div className="vlm-attempts-size">
                    <span>{tt(pluralKey('attempts.files', stat.files), { count: stat.files })}</span>
                    {stat.added > 0 && <span className="vlm-changes-plus">+{stat.added}</span>}
                    {stat.removed > 0 && <span className="vlm-changes-minus">−{stat.removed}</span>}
                  </div>
                ) : stats[t.id] !== undefined ? (
                  <div className="vlm-attempts-size">{tt('attempts.noChanges')}</div>
                ) : null}
                {summary && <p className="vlm-attempts-summary">{summary}</p>}
                {!t.discarded && (
                  <div className="vlm-attempts-actions">
                    {t.branch && (
                      <button type="button" className="vlm-attempts-btn" onClick={() => onViewDiff(t)}>
                        {tt('attempts.viewDiff')}
                      </button>
                    )}
                    {!keptId && keepable && (
                      <button
                        type="button"
                        className="vlm-attempts-btn is-primary"
                        disabled={!settled || busy}
                        onClick={() => void keep(t)}
                      >
                        {tt('attempts.keep')}
                      </button>
                    )}
                    {keptId && !isKept && (
                      <button
                        type="button"
                        className="vlm-attempts-btn"
                        disabled={busy}
                        onClick={() => void setAside([t])}
                      >
                        {tt('attempts.setAside')}
                      </button>
                    )}
                  </div>
                )}
              </section>
            );
          })}
        </div>
        <p className="vlm-attempts-foot">{settled ? tt('attempts.footnote') : tt('attempts.waiting')}</p>
      </div>
    </div>
  );
}
