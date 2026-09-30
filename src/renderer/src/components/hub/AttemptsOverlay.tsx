import { TaskUsageLine } from './TaskUsageLine';
import { useEffect, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { useBackground } from '@/stores/background';
import { useRemoteFleet } from '@/stores/remote-fleet';
import { toast } from '@/lib/toast';
import { unwrapIpcError } from '@/lib/ipc-error';
import { confirmMergeAgainstCheck, taskCheckSentence } from '@/lib/task-check';
import { attemptsSettled, keptAttempt, parseShortstat } from '@/lib/attempts';
import { pluralKey, useT } from '@/i18n';
import type { TranslationKey } from '@/i18n/en';
import { TaskCheckMark } from './TaskCheckMark';
import { AcceptanceList } from './AcceptanceList';
import type { BackgroundTaskSummary } from '@shared/types';

/**
 * AttemptsOverlay — N attempts at one brief, side by side. Each lane answers
 * the questions a choice is made on: which model, did it finish, what did the
 * project's checks say, how big is the change, and what did it say it did.
 * Keep merges that lane and sets the others aside (worktree and branch gone).
 * Keep waits until every lane has settled, so no lane loses by being slow.
 * On a runner (`runner`) the lanes' branches live on that machine: Keep opens
 * the kept lane's pull request there and sets the others aside there.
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
  runner,
  onClose,
  onViewDiff,
}: {
  group: string;
  /** The runner every lane ran on; absent for this machine's fleet. */
  runner?: string;
  onClose: () => void;
  onViewDiff: (task: BackgroundTaskSummary) => void;
}) {
  const tt = useT();
  const localTasks = useBackground((s) => s.tasks);
  const remoteTasks = useRemoteFleet((s) => (runner ? s.fleets.find((f) => f.runner === runner)?.tasks : undefined));
  const lanes = useMemo(
    () =>
      (runner ? (remoteTasks ?? []) : localTasks)
        .filter((t) => t.attemptGroup === group)
        .sort((a, b) => a.createdAt - b.createdAt),
    [runner, remoteTasks, localTasks, group]
  );
  const [stats, setStats] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  // The model's pick, for this machine's races: a runner's lanes are judged there or not at all.
  const [verdict, setVerdict] = useState<{ taskId: string; why: string } | null>(null);
  const [judging, setJudging] = useState(false);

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
      (runner ? window.api.remote.taskDiff(runner, id) : window.api.background.diff(id))
        .then((d) => setStats((s) => ({ ...s, [id]: d.shortstat })))
        .catch((err) => toast.error(unwrapIpcError(err)));
    }
    // `stats` is read to skip lanes already asked; re-asking on its change would loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [finishedIds]);

  if (lanes.length === 0) return null;
  const settled = attemptsSettled(lanes);
  const keptId = keptAttempt(lanes)?.id ?? null;
  const brief = lanes[0]!.prompt;

  const judge = async (): Promise<void> => {
    setJudging(true);
    try {
      setVerdict(await window.api.background.judgeAttempts(group));
    } catch (err) {
      toast.error(unwrapIpcError(err));
    } finally {
      setJudging(false);
    }
  };
  const finished = lanes.filter((t) => t.status === 'completed' && !!t.branch && !t.discarded).length;

  const setAside = async (others: BackgroundTaskSummary[]): Promise<void> => {
    const results = await Promise.allSettled(
      others.map((t) => (runner ? window.api.remote.taskDiscard(runner, t.id) : window.api.background.discard(t.id)))
    );
    if (runner) window.dispatchEvent(new CustomEvent('vellum:remote-fleet-changed'));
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
      const branch = winner.branch ?? winner.id.slice(0, 8);
      if (runner) {
        const url = await window.api.remote.taskOpenPr(runner, winner.id);
        await setAside(lanes.filter((t) => t.id !== winner.id && !t.discarded));
        toast.success(tt('attempts.keptRemote', { branch, runner }));
        window.open(url, '_blank');
      } else {
        await window.api.background.merge(winner.id);
        await setAside(lanes.filter((t) => t.id !== winner.id && !t.discarded));
        toast.success(tt('attempts.kept', { branch }));
      }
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
            {verdict && (
              <p className="vlm-attempts-verdict" role="status">
                {tt('attempts.recommended', { lane: (lanes.findIndex((t) => t.id === verdict.taskId) + 1) || '?' })} {verdict.why}
              </p>
            )}
          </div>
          {!runner && settled && !keptId && finished >= 2 && (
            <button type="button" className="vlm-attempts-btn" disabled={judging} onClick={() => void judge()}>
              {judging ? tt('attempts.judging') : tt('attempts.judge')}
            </button>
          )}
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
                className={`vlm-attempts-lane${isKept ? ' is-kept' : ''}${t.discarded ? ' is-set-aside' : ''}${verdict?.taskId === t.id ? ' is-recommended' : ''}`}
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
                {t.usage && (
                  <div className="vlm-attempts-size">
                    <TaskUsageLine usage={t.usage} />
                  </div>
                )}
                {t.check && (
                  <div className={`vlm-task-check-line is-${t.check.status}`}>
                    <TaskCheckMark check={t.check} />
                    <span>{taskCheckSentence(t.check)}</span>
                  </div>
                )}
                {t.acceptance && <AcceptanceList results={t.acceptance} compact />}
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
