import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { Brush, ChevronRight, CornerUpLeft, FileText, GitMerge, GitPullRequest, Radar, RotateCcw, Terminal, X } from 'lucide-react';
import { useBackground } from '@/stores/background';
import { useChat } from '@/stores/chat';
import { useChatSessions } from '@/stores/chat-sessions';
import { openSession } from './ProjectsSection';
import { toast } from '@/lib/toast';
import { unwrapIpcError } from '@/lib/ipc-error';
import { pushTaskToPullRequest } from '@/lib/pr-fix';
import { useT } from '@/i18n';
import type { TaskDiffData } from './TaskDiffOverlay';
import { TaskCheckMark } from './TaskCheckMark';
import { attemptsSettled, foldAttempts, keptAttempt } from '@/lib/attempts';
import { confirmMergeAgainstCheck } from '@/lib/task-check';
import { confirm } from '@/components/ConfirmDialog';
import { readyToMerge } from '@shared/merge-ready';
import { describeToolEvent } from '@/lib/tool-wording';
import type { TaskActivity } from '@shared/types';
import type { BackgroundTaskSummary } from '@shared/types';

/**
 * TasksSection — the fleet view in the sidebar (Codex-style parallel tasks
 * as a first-class surface). One quiet row per background task: status dot,
 * prompt, elapsed; completed worktree tasks grow a Merge action, live ones
 * an abort. Renders nothing while there are no tasks, so the sidebar stays
 * clean for the common single-chat flow. `vellum:open-tasks-panel` (fired by
 * the composer status-line badge) expands and scrolls to it.
 */

// Each opens on a click, never at first paint: their chunks load then (the
// main bundle sits at its budget).
const TaskDiffOverlay = lazy(() => import('./TaskDiffOverlay').then((m) => ({ default: m.TaskDiffOverlay })));
const TaskLogOverlay = lazy(() => import('./TaskLogOverlay').then((m) => ({ default: m.TaskLogOverlay })));
const AttemptsOverlay = lazy(() => import('./AttemptsOverlay').then((m) => ({ default: m.AttemptsOverlay })));

export function taskDotColor(status: BackgroundTaskSummary['status']): string {
  switch (status) {
    case 'running': return 'var(--warning)';
    case 'completed': return 'var(--accent, var(--success))';
    case 'failed': return 'var(--danger)';
    case 'aborted': return 'var(--text-muted)';
    default: return 'var(--text-muted)';
  }
}

/** One dot for a group: live while any lane runs, the kept lane's once one
 *  is kept, failed only when every lane failed. */
function groupStatus(group: BackgroundTaskSummary[]): BackgroundTaskSummary['status'] {
  if (!attemptsSettled(group)) return 'running';
  if (keptAttempt(group)) return 'completed';
  return group.every((t) => t.status === 'failed') ? 'failed' : 'completed';
}

/** The step a running task is on, in the words the chat's timeline uses. */
export function activitySentence(a: TaskActivity): string {
  return describeToolEvent({ id: 'activity', name: a.tool, partialJson: '', finalInput: a.input, status: 'running' }, true);
}

export function taskElapsed(t: BackgroundTaskSummary): string {
  const start = t.startedAt ?? t.createdAt;
  const end = t.endedAt ?? Date.now();
  const secs = Math.max(0, Math.round((end - start) / 1000));
  if (secs < 60) return `${secs}s`;
  return `${Math.floor(secs / 60)}m${secs % 60 ? ` ${secs % 60}s` : ''}`;
}

export function TasksSection() {
  const tt = useT();
  const tasks = useBackground((s) => s.tasks);
  const [collapsed, setCollapsed] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [diffView, setDiffView] = useState<TaskDiffData | null>(null);
  const [logTaskId, setLogTaskId] = useState<string | null>(null);
  const [attemptsGroup, setAttemptsGroup] = useState<string | null>(null);
  const sectionRef = useRef<HTMLElement>(null);
  // Which rows the sentinel started, so a task nobody here asked for says who did.
  const workspaceRoot = useChat((s) => s.workspaceRoot);
  const [bySentinel, setBySentinel] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    const api = window.api.sentinel;
    if (!workspaceRoot || !api) {
      setBySentinel(new Set());
      return;
    }
    const read = (v: { proposals: Array<{ taskId?: string; startedBy?: string }> }): void =>
      setBySentinel(new Set(v.proposals.flatMap((p) => (p.taskId && p.startedBy === 'sentinel' ? [p.taskId] : []))));
    api.get().then(read).catch(() => setBySentinel(new Set()));
    return api.onChanged(read);
  }, [workspaceRoot]);

  useEffect(() => {
    const onOpen = (): void => {
      setCollapsed(false);
      sectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    };
    window.addEventListener('vellum:open-tasks-panel', onOpen);
    return () => window.removeEventListener('vellum:open-tasks-panel', onOpen);
  }, []);

  const merge = useCallback(async (t: BackgroundTaskSummary) => {
    if (!(await confirmMergeAgainstCheck(t.check))) return;
    setBusyId(t.id);
    try {
      await window.api.background.merge(t.id);
      toast.success(`Merged ${t.branch ?? t.id.slice(0, 8)}.`);
    } catch (err) {
      toast.error(unwrapIpcError(err));
    } finally {
      setBusyId(null);
    }
  }, []);

  const openDiff = useCallback(async (t: BackgroundTaskSummary) => {
    if (!t.branch) return;
    setBusyId(t.id);
    try {
      const d = await window.api.background.diff(t.id);
      setDiffView({
        taskId: t.id,
        prompt: t.prompt,
        branch: d.branch,
        shortstat: d.shortstat,
        diff: d.diff,
        // An attempt is merged by keeping it, so the losers go with it.
        mergeable: t.status === 'completed' && !t.pullRequest && !t.attemptGroup,
        ...(t.pullRequest ? { pullRequest: t.pullRequest } : {}),
        ...(t.check ? { check: t.check } : {}),
        ...(t.acceptance ? { acceptance: t.acceptance } : {}),
        ...(t.conflicts ? { conflicts: t.conflicts } : {}),
        ...(t.usage ? { usage: t.usage } : {}),
      });
    } catch (err) {
      toast.error(unwrapIpcError(err));
    } finally {
      setBusyId(null);
    }
  }, []);

  const openPR = useCallback(async (t: BackgroundTaskSummary) => {
    setBusyId(t.id);
    try {
      const url = await window.api.background.openPR(t.id);
      toast.success(url);
      window.open(url, '_blank');
    } catch (err) {
      toast.error(unwrapIpcError(err));
    } finally {
      setBusyId(null);
    }
  }, []);

  // The attention list acts on a task through this section, which owns the
  // overlays — one diff, one comparison, one log open at a time.
  useEffect(() => {
    const onDiff = (e: Event): void => {
      const id = (e as CustomEvent<{ taskId: string }>).detail.taskId;
      const t = useBackground.getState().tasks.find((x) => x.id === id);
      if (t) void openDiff(t);
    };
    const onAttempts = (e: Event): void => setAttemptsGroup((e as CustomEvent<{ group: string }>).detail.group);
    const onLog = (e: Event): void => setLogTaskId((e as CustomEvent<{ taskId: string }>).detail.taskId);
    window.addEventListener('vellum:open-task-diff', onDiff);
    window.addEventListener('vellum:open-attempts', onAttempts);
    window.addEventListener('vellum:open-task-log', onLog);
    return () => {
      window.removeEventListener('vellum:open-task-diff', onDiff);
      window.removeEventListener('vellum:open-attempts', onAttempts);
      window.removeEventListener('vellum:open-task-log', onLog);
    };
  }, [openDiff]);

  const retry = useCallback(async (t: BackgroundTaskSummary) => {
    setBusyId(t.id);
    try {
      await window.api.background.retry(t.id);
      toast.success(tt('task.retried'));
    } catch (err) {
      toast.error(unwrapIpcError(err));
    } finally {
      setBusyId(null);
    }
  }, [tt]);

  const abort = useCallback(async (t: BackgroundTaskSummary) => {
    setBusyId(t.id);
    try {
      await window.api.background.abort(t.id);
    } catch (err) {
      toast.error(unwrapIpcError(err));
    } finally {
      setBusyId(null);
    }
  }, []);

  if (tasks.length === 0) return null;

  // What the header can promise: rows whose work landed or was retried and
  // still hold a worktree or branch. Main may also drop failures that left nothing.
  const tidyable = tasks.filter(
    (t) => !t.discarded && !!t.branch && t.status !== 'running' && t.status !== 'pending' && (!!t.landed || !!t.retried)
  ).length;
  const mergeable = tasks.filter(readyToMerge).length;
  const mergeAllReady = async (): Promise<void> => {
    const ok = await confirm({
      title: tt('task.mergeReadyTitle', { count: mergeable }),
      body: tt('task.mergeReadyBody'),
      confirmLabel: tt('task.mergeReadyConfirm'),
    });
    if (!ok) return;
    try {
      const { merged, stoppedAt } = await window.api.background.mergeReady();
      if (stoppedAt) {
        const at = tasks.find((t) => t.id === stoppedAt.taskId)?.prompt ?? stoppedAt.taskId.slice(0, 8);
        toast.error(tt('task.mergeReadyStopped', { merged, task: at, reason: stoppedAt.reason }));
      } else {
        toast.success(tt('task.mergeReadyDone', { merged }));
      }
    } catch (err) {
      toast.error(unwrapIpcError(err));
    }
  };
  const tidy = async (): Promise<void> => {
    try {
      const { removed, kept } = await window.api.background.tidy();
      toast.success(kept > 0 ? tt('task.tidiedKept', { removed, kept }) : tt('task.tidied', { removed }));
    } catch (err) {
      toast.error(unwrapIpcError(err));
    }
  };

  // Live first, then newest-first within each group.
  const ordered = [...tasks].sort((a, b) => {
    const liveA = a.status === 'running' || a.status === 'pending' ? 0 : 1;
    const liveB = b.status === 'running' || b.status === 'pending' ? 0 : 1;
    return liveA - liveB || b.createdAt - a.createdAt;
  });

  return (
    <section ref={sectionRef} className="vlm-hub-section vlm-hub-chats-section">
      <div className="group/tasks-head relative">
        <button
          type="button"
          className="vlm-hub-section-header vlm-hub-section-toggle"
          onClick={() => setCollapsed((c) => !c)}
          aria-expanded={!collapsed}
        >
          <span className="vlm-hub-section-label">{tt('hub.tasks')}</span>
          <ChevronRight
            className={`vlm-hub-section-caret ${collapsed ? '' : 'rotate-90'}`}
            strokeWidth={2}
          />
        </button>
        {mergeable >= 2 && (
          <button
            type="button"
            onClick={() => void mergeAllReady()}
            className={`vlm-tasks-tidy vlm-tasks-merge${tidyable > 0 ? ' is-second' : ''}`}
            title={tt('task.mergeReady', { count: mergeable })}
            aria-label={tt('task.mergeReady', { count: mergeable })}
          >
            <GitMerge size={11} aria-hidden />
          </button>
        )}
        {tidyable > 0 && (
          <button
            type="button"
            onClick={() => void tidy()}
            className="vlm-tasks-tidy"
            title={tt('task.tidy', { count: tidyable })}
            aria-label={tt('task.tidy', { count: tidyable })}
          >
            <Brush size={11} aria-hidden />
          </button>
        )}
      </div>
      {!collapsed && (
        <div className="flex flex-col px-1">
          {foldAttempts(ordered).slice(0, 12).map((item) => {
            if (item.kind === 'attempts') {
              const status = groupStatus(item.tasks);
              return (
                <div
                  key={item.group}
                  role="button"
                  tabIndex={0}
                  className="group/task vlm-hub-chat-row cursor-pointer"
                  onClick={() => setAttemptsGroup(item.group)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setAttemptsGroup(item.group);
                    }
                  }}
                  title={tt('attempts.compare')}
                >
                  <span
                    aria-hidden
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${status === 'running' ? 'animate-pulse' : ''}`}
                    style={{ background: taskDotColor(status) }}
                  />
                  <span className="vlm-hub-chat-title">{item.tasks[0]!.prompt}</span>
                  <span className="vlm-hub-chat-time">{tt('attempts.count', { count: item.tasks.length })}</span>
                </div>
              );
            }
            if (item.kind === 'plan') {
              const live = item.tasks.some((x) => x.status === 'running' || x.status === 'pending');
              const failed = item.tasks.some((x) => x.status === 'failed');
              const open = (): void => {
                window.dispatchEvent(new CustomEvent('vlm:open-task-plan', { detail: { planId: item.planId } }));
              };
              return (
                <div
                  key={item.planId}
                  role="button"
                  tabIndex={0}
                  className="group/task vlm-hub-chat-row cursor-pointer"
                  onClick={open}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      open();
                    }
                  }}
                  title={tt('taskplan.open')}
                >
                  <span
                    aria-hidden
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${live ? 'animate-pulse' : ''}`}
                    style={{ background: taskDotColor(live ? 'running' : failed ? 'failed' : 'completed') }}
                  />
                  <span className="vlm-hub-chat-title">{tt('taskplan.row')}</span>
                  <span className="vlm-hub-chat-time">{tt('taskplan.steps', { count: item.tasks.length })}</span>
                </div>
              );
            }
            const t = item.task;
            const live = t.status === 'running' || t.status === 'pending';
            // A `/fix-pr` task is pushed to its PR, never merged into your
            // branch (that would merge the PR) or opened as a PR of its own.
            const mergeable = t.status === 'completed' && !!t.branch && !t.pullRequest;
            const pushable = t.status === 'completed' && !!t.branch && !!t.pullRequest;
            // Hover shows the tail of the live stream — a glance answers
            // "what is it doing right now" without opening anything.
            const tail = (t.recentOutput ?? []).slice(-3).join('\n');
            const rowTitle = tail ? `${t.prompt}\n—\n${tail}` : t.prompt;
            return (
              <div
                key={t.id}
                className={`group/task vlm-hub-chat-row ${t.branch ? 'cursor-pointer' : 'cursor-default'}`}
                onClick={t.branch ? () => void openDiff(t) : undefined}
                title={t.branch ? tt('hub.taskDiffOpen') : undefined}
              >
                <span
                  aria-hidden
                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${live ? 'animate-pulse' : ''}`}
                  style={{ background: taskDotColor(t.status) }}
                />
                {bySentinel.has(t.id) && (
                  <Radar size={11} className="shrink-0 text-text-muted" aria-label={tt('sentinel.startedItself')}>
                    <title>{tt('sentinel.startedItself')}</title>
                  </Radar>
                )}
                <span className="vlm-hub-chat-title" title={rowTitle}>
                  {t.prompt}
                </span>
                {live && t.activity && (
                  <span className="vlm-task-activity" aria-live="polite">{activitySentence(t.activity)}</span>
                )}
                {t.check && <TaskCheckMark check={t.check} />}
                <span className="vlm-hub-chat-time">{t.queued ? tt('task.queued') : taskElapsed(t)}</span>
                {!live && t.branch && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      window.dispatchEvent(
                        new CustomEvent('vlm:fill-chat-input', {
                          detail: { text: `/follow-up ${t.id.slice(0, 8)} ` },
                        })
                      );
                    }}
                    className="hidden shrink-0 rounded p-0.5 text-text-muted hover:bg-[var(--bg-elevated)] hover:text-text-secondary group-hover/task:inline-grid"
                    title={tt('hub.taskFollowUp')}
                    aria-label={tt('hub.taskFollowUp')}
                  >
                    <CornerUpLeft size={11} />
                  </button>
                )}
                {t.chatId && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void openSession(
                        t.chatId!,
                        useChat.getState().loadTurns,
                        useChatSessions.getState().setActiveChatId
                      );
                    }}
                    className="hidden shrink-0 rounded p-0.5 text-text-muted hover:bg-[var(--bg-elevated)] hover:text-text-secondary group-hover/task:inline-grid"
                    title={tt('hub.taskTranscript')}
                    aria-label={tt('hub.taskTranscript')}
                  >
                    <FileText size={11} />
                  </button>
                )}
                {(t.recentOutput?.length ?? 0) > 0 && (
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); setLogTaskId(t.id); }}
                    className="hidden shrink-0 rounded p-0.5 text-text-muted hover:bg-[var(--bg-elevated)] hover:text-text-secondary group-hover/task:inline-grid"
                    title={tt('hub.taskLog')}
                    aria-label={tt('hub.taskLog')}
                  >
                    <Terminal size={11} />
                  </button>
                )}
                {t.prUrl ? (
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); window.open(t.prUrl!, '_blank'); }}
                    className="hidden shrink-0 rounded p-0.5 text-text-muted hover:bg-[var(--bg-elevated)] hover:text-text-secondary group-hover/task:inline-grid"
                    title={tt('hub.taskPrView')}
                    aria-label={tt('hub.taskPrView')}
                  >
                    <GitPullRequest size={11} />
                  </button>
                ) : mergeable ? (
                  <button
                    type="button"
                    disabled={busyId !== null}
                    onClick={(e) => { e.stopPropagation(); void openPR(t); }}
                    className="hidden shrink-0 rounded p-0.5 text-text-muted hover:bg-[var(--bg-elevated)] hover:text-text-secondary group-hover/task:inline-grid disabled:opacity-40"
                    title={tt('hub.taskPrCreate')}
                    aria-label={tt('hub.taskPrCreate')}
                  >
                    <GitPullRequest size={11} />
                  </button>
                ) : null}
                {pushable && (
                  <button
                    type="button"
                    disabled={busyId !== null}
                    onClick={(e) => { e.stopPropagation(); void pushTaskToPullRequest(t); }}
                    className="hidden shrink-0 rounded p-0.5 text-text-muted hover:bg-[var(--bg-elevated)] hover:text-text-secondary group-hover/task:inline-grid disabled:opacity-40"
                    title={tt('prfix.push', { n: t.pullRequest ?? 0 })}
                    aria-label={tt('prfix.push', { n: t.pullRequest ?? 0 })}
                  >
                    <GitPullRequest size={11} />
                  </button>
                )}
                {mergeable && (
                  <button
                    type="button"
                    disabled={busyId !== null}
                    onClick={(e) => { e.stopPropagation(); void merge(t); }}
                    className="hidden shrink-0 rounded p-0.5 text-text-muted hover:bg-[var(--bg-elevated)] hover:text-text-secondary group-hover/task:inline-grid disabled:opacity-40"
                    title={tt('hub.taskMergeHint')}
                    aria-label={tt('hub.taskMerge')}
                  >
                    <GitMerge size={11} />
                  </button>
                )}
                {(t.status === 'failed' || t.status === 'aborted') && !t.retried && (
                  <button
                    type="button"
                    disabled={busyId !== null}
                    onClick={(e) => { e.stopPropagation(); void retry(t); }}
                    className="hidden shrink-0 rounded p-0.5 text-text-muted hover:bg-[var(--bg-elevated)] hover:text-text-secondary group-hover/task:inline-grid disabled:opacity-40"
                    title={tt('task.retry')}
                    aria-label={tt('task.retry')}
                  >
                    <RotateCcw size={11} />
                  </button>
                )}
                {live && (
                  <button
                    type="button"
                    disabled={busyId !== null}
                    onClick={(e) => { e.stopPropagation(); void abort(t); }}
                    className="hidden shrink-0 rounded p-0.5 text-text-muted hover:bg-[var(--bg-elevated)] hover:text-[var(--danger)] group-hover/task:inline-grid disabled:opacity-40"
                    title={tt('hub.taskAbort')}
                    aria-label={tt('hub.taskAbort')}
                  >
                    <X size={11} />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
      {/* The diff opens IN PLACE of the comparison and hands back to it on
          close: two dialogs stacked would split the focus trap. */}
      <Suspense fallback={null}>
        {attemptsGroup && !diffView && (
          <AttemptsOverlay group={attemptsGroup} onClose={() => setAttemptsGroup(null)} onViewDiff={(t) => void openDiff(t)} />
        )}
        {diffView && (
          <TaskDiffOverlay
            data={diffView}
            onClose={() => setDiffView(null)}
            onMerged={() => setDiffView(null)}
          />
        )}
        {logTaskId && (
          <TaskLogOverlay taskId={logTaskId} onClose={() => setLogTaskId(null)} />
        )}
      </Suspense>
    </section>
  );
}
