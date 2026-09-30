import { useCallback, useEffect, useState } from 'react';
import { Brush, ChevronRight, FileText, GitPullRequest, RotateCcw, Trash2, X } from 'lucide-react';
import { toast } from '@/lib/toast';
import { unwrapIpcError } from '@/lib/ipc-error';
import { confirm } from '@/components/ConfirmDialog';
import { useT } from '@/i18n';
import { useRemoteFleet } from '@/stores/remote-fleet';
import { TaskDiffOverlay, type TaskDiffData } from './TaskDiffOverlay';
import { RemoteTranscriptOverlay } from './RemoteTranscriptOverlay';
import { AttemptsOverlay } from './AttemptsOverlay';
import { attemptsSettled, foldAttempts, keptAttempt } from '@/lib/attempts';
import { activitySentence, taskDotColor, taskElapsed } from './TasksSection';
import { RunnerSentinel } from './RunnerSentinel';
import type { BackgroundTaskSummary } from '@shared/types';

/**
 * RemoteTasksSection — the tasks running on other machines (`vellum serve`
 * runners), in the same rows the local fleet uses. The machine is named once,
 * as the group's label; the folder it serves is that label's title, so a
 * task is never read as this folder's.
 *
 * Polled, because a runner has no channel back to this app: a remote task
 * runs for minutes, and one GET per runner every fifteen seconds shows its
 * end within a glance of it. Skipped while the window is hidden.
 */
const REMOTE_FLEET_POLL_MS = 15_000;

const ROW_ACTION_BASE =
  'hidden shrink-0 rounded p-0.5 text-text-muted hover:bg-[var(--bg-elevated)] group-hover/task:inline-grid disabled:opacity-40';
const ROW_ACTION = `${ROW_ACTION_BASE} hover:text-text-secondary`;

export function RemoteTasksSection() {
  const tt = useT();
  const fleets = useRemoteFleet((s) => s.fleets);
  const setFleets = useRemoteFleet((s) => s.setFleets);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  // Needs you points at a runner's sentinel: its section unfolds.
  useEffect(() => {
    const show = (e: Event): void => {
      const runner = (e as CustomEvent<{ runner?: string }>).detail?.runner;
      if (runner) setCollapsed((c) => ({ ...c, [runner]: false }));
    };
    window.addEventListener('vlm:show-runner-sentinel', show);
    return () => window.removeEventListener('vlm:show-runner-sentinel', show);
  }, []);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [diffView, setDiffView] = useState<TaskDiffData | null>(null);
  const [transcript, setTranscript] = useState<{ runner: string; taskId: string; chatId: string } | null>(null);
  const [attempts, setAttempts] = useState<{ runner: string; group: string } | null>(null);

  const refresh = useCallback(async () => {
    if (document.hidden) return;
    try {
      setFleets(await window.api.remote.fleets());
    } catch (err) {
      // Each runner's failure rides on its entry; this is the IPC itself,
      // said once rather than toasted every poll.
      console.warn('[remote-fleet] could not list runners:', unwrapIpcError(err));
    }
  }, [setFleets]);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), REMOTE_FLEET_POLL_MS);
    const onChanged = (): void => void refresh();
    window.addEventListener('vellum:remote-fleet-changed', onChanged);
    document.addEventListener('visibilitychange', onChanged);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('vellum:remote-fleet-changed', onChanged);
      document.removeEventListener('visibilitychange', onChanged);
    };
  }, [refresh]);

  const act = useCallback(
    async (t: BackgroundTaskSummary, run: () => Promise<unknown>) => {
      setBusyId(t.id);
      try {
        await run();
        await refresh();
      } catch (err) {
        toast.error(unwrapIpcError(err));
      } finally {
        setBusyId(null);
      }
    },
    [refresh]
  );

  const openDiff = useCallback(
    (runner: string, t: BackgroundTaskSummary): void =>
      void act(t, async () => {
        const d = await window.api.remote.taskDiff(runner, t.id);
        setDiffView({
          taskId: t.id,
          prompt: t.prompt,
          branch: d.branch,
          shortstat: d.shortstat,
          diff: d.diff,
          mergeable: t.status === 'completed' && !t.prUrl && !t.discarded,
          ...(t.usage ? { usage: t.usage } : {}),
          runner,
          ...(t.acceptance ? { acceptance: t.acceptance } : {}),
          ...(t.check ? { check: t.check } : {}),
        });
      }),
    [act]
  );

  // "Needs you" opens a runner's task through this section, which owns the overlay.
  useEffect(() => {
    const onOpen = (e: Event): void => {
      const { runner, taskId } = (e as CustomEvent<{ runner: string; taskId: string }>).detail;
      const t = useRemoteFleet.getState().fleets.find((f) => f.runner === runner)?.tasks.find((x) => x.id === taskId);
      if (!t) return;
      // A task that failed before its worktree existed has only its reason to show.
      if (!t.branch) toast.error(t.error ?? tt('attention.failed'));
      else openDiff(runner, t);
    };
    const onAttempts = (e: Event): void => setAttempts((e as CustomEvent<{ runner: string; group: string }>).detail);
    window.addEventListener('vellum:open-remote-task', onOpen);
    window.addEventListener('vellum:open-remote-attempts', onAttempts);
    return () => {
      window.removeEventListener('vellum:open-remote-task', onOpen);
      window.removeEventListener('vellum:open-remote-attempts', onAttempts);
    };
  }, [openDiff, tt]);

  const openPR = (runner: string, t: BackgroundTaskSummary): void =>
    void act(t, async () => {
      const url = await window.api.remote.taskOpenPr(runner, t.id);
      toast.success(url);
      window.open(url, '_blank');
    });

  const discard = async (runner: string, t: BackgroundTaskSummary): Promise<void> => {
    const ok = await confirm({
      title: tt('remote.discardTitle'),
      body: tt('remote.discardBody', { runner, branch: t.branch ?? '' }),
      confirmLabel: tt('remote.discard'),
      danger: true,
    });
    if (ok) void act(t, () => window.api.remote.taskDiscard(runner, t.id));
  };

  const retry = (runner: string, t: BackgroundTaskSummary): void =>
    void act(t, async () => {
      await window.api.remote.taskRetry(runner, t.id);
      toast.success(tt('task.retried'));
      window.dispatchEvent(new CustomEvent('vellum:remote-fleet-changed'));
    });

  const tidy = async (runner: string): Promise<void> => {
    try {
      const { removed, kept } = await window.api.remote.tidy(runner);
      toast.success(kept > 0 ? tt('task.tidiedKept', { removed, kept }) : tt('task.tidied', { removed }));
      window.dispatchEvent(new CustomEvent('vellum:remote-fleet-changed'));
    } catch (err) {
      toast.error(unwrapIpcError(err));
    }
  };

  const shown = fleets.filter((f) => f.failure || f.tasks.some((t) => !t.discarded));
  if (shown.length === 0) return null;

  return (
    <>
      {shown.map((fleet) => {
        const open = !collapsed[fleet.runner];
        const tasks = fleet.tasks
          .filter((t) => !t.discarded)
          .sort((a, b) => {
            const liveA = a.status === 'running' || a.status === 'pending' ? 0 : 1;
            const liveB = b.status === 'running' || b.status === 'pending' ? 0 : 1;
            return liveA - liveB || b.createdAt - a.createdAt;
          });
        // Same rule the local header counts by: work landed or retried, still holding a branch.
        const tidyable = tasks.filter((t) => !!t.branch && t.status !== 'running' && t.status !== 'pending' && (!!t.landed || !!t.retried || !!t.prUrl)).length;
        return (
          <section key={fleet.runner} className="vlm-hub-section vlm-hub-chats-section">
            <div className="group/tasks-head relative">
            <button
              type="button"
              className="vlm-hub-section-header vlm-hub-section-toggle"
              onClick={() => setCollapsed((c) => ({ ...c, [fleet.runner]: open }))}
              aria-expanded={open}
              title={fleet.root ? tt('remote.fleetFolder', { root: fleet.root }) : undefined}
            >
              <span className="vlm-hub-section-label">{tt('remote.fleetOn', { runner: fleet.runner })}</span>
              <ChevronRight className={`vlm-hub-section-caret ${open ? 'rotate-90' : ''}`} strokeWidth={2} />
            </button>
            {tidyable > 0 && (
              <button
                type="button"
                onClick={() => void tidy(fleet.runner)}
                className="vlm-tasks-tidy"
                title={tt('task.tidy', { count: tidyable })}
                aria-label={tt('task.tidy', { count: tidyable })}
              >
                <Brush size={11} aria-hidden />
              </button>
            )}
            </div>
            {!fleet.failure && !open && <RunnerSentinel runner={fleet.runner} hidden />}
            {open && (
              <div className="flex flex-col px-1">
                {!fleet.failure && <RunnerSentinel runner={fleet.runner} />}
                {fleet.failure && (
                  <div className="vlm-hub-chat-row cursor-default" title={fleet.failure}>
                    <span aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: 'var(--danger)' }} />
                    <span className="vlm-hub-chat-title text-text-muted">{fleet.failure}</span>
                  </div>
                )}
                {foldAttempts(tasks).slice(0, 12).map((item) => {
                  if (item.kind === 'attempts') {
                    const live = !attemptsSettled(item.tasks);
                    const status = live ? 'running' : keptAttempt(item.tasks) || item.tasks.some((x) => x.status === 'completed') ? 'completed' : 'failed';
                    const open = (): void => setAttempts({ runner: fleet.runner, group: item.group });
                    return (
                      <div
                        key={item.group}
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
                        title={tt('attempts.compare')}
                      >
                        <span
                          aria-hidden
                          className={`h-1.5 w-1.5 shrink-0 rounded-full ${live ? 'animate-pulse' : ''}`}
                          style={{ background: taskDotColor(status) }}
                        />
                        <span className="vlm-hub-chat-title">{item.tasks[0]!.prompt}</span>
                        <span className="vlm-hub-chat-time">{tt('attempts.count', { count: item.tasks.length })}</span>
                      </div>
                    );
                  }
                  if (item.kind !== 'task') return null;
                  const t = item.task;
                  const live = t.status === 'running' || t.status === 'pending';
                  const tail = (t.recentOutput ?? []).slice(-3).join('\n');
                  return (
                    <div
                      key={t.id}
                      className={`group/task vlm-hub-chat-row ${t.branch ? 'cursor-pointer' : 'cursor-default'}`}
                      onClick={t.branch ? () => openDiff(fleet.runner, t) : undefined}
                      title={t.branch ? tt('hub.taskDiffOpen') : undefined}
                    >
                      <span
                        aria-hidden
                        className={`h-1.5 w-1.5 shrink-0 rounded-full ${live ? 'animate-pulse' : ''}`}
                        style={{ background: taskDotColor(t.status) }}
                      />
                      <span className="vlm-hub-chat-title" title={tail ? `${t.prompt}\n—\n${tail}` : t.error ?? t.prompt}>
                        {t.prompt}
                      </span>
                      {live && t.activity && <span className="vlm-task-activity">{activitySentence(t.activity)}</span>}
                      <span className="vlm-hub-chat-time">{t.queued ? tt('task.queued') : taskElapsed(t)}</span>
                      {t.chatId && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setTranscript({ runner: fleet.runner, taskId: t.id, chatId: t.chatId! });
                          }}
                          className={ROW_ACTION}
                          title={tt('remote.transcriptOpen')}
                          aria-label={tt('remote.transcriptOpen')}
                        >
                          <FileText size={11} />
                        </button>
                      )}
                      {t.prUrl ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            window.open(t.prUrl!, '_blank');
                          }}
                          className={ROW_ACTION}
                          title={tt('hub.taskPrView')}
                          aria-label={tt('hub.taskPrView')}
                        >
                          <GitPullRequest size={11} />
                        </button>
                      ) : t.status === 'completed' && t.branch ? (
                        <button
                          type="button"
                          disabled={busyId !== null}
                          onClick={(e) => {
                            e.stopPropagation();
                            openPR(fleet.runner, t);
                          }}
                          className={ROW_ACTION}
                          title={tt('hub.taskPrCreate')}
                          aria-label={tt('hub.taskPrCreate')}
                        >
                          <GitPullRequest size={11} />
                        </button>
                      ) : null}
                      {!live && t.branch && (
                        <button
                          type="button"
                          disabled={busyId !== null}
                          onClick={(e) => {
                            e.stopPropagation();
                            void discard(fleet.runner, t);
                          }}
                          className={ROW_ACTION}
                          title={tt('remote.discard')}
                          aria-label={tt('remote.discard')}
                        >
                          <Trash2 size={11} />
                        </button>
                      )}
                      {(t.status === 'failed' || t.status === 'aborted') && !t.retried && (
                        <button
                          type="button"
                          disabled={busyId !== null}
                          onClick={(e) => {
                            e.stopPropagation();
                            retry(fleet.runner, t);
                          }}
                          className={ROW_ACTION}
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
                          onClick={(e) => {
                            e.stopPropagation();
                            void act(t, () => window.api.remote.taskAbort(fleet.runner, t.id));
                          }}
                          className={`${ROW_ACTION_BASE} hover:text-[var(--danger)]`}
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
          </section>
        );
      })}
      {transcript && <RemoteTranscriptOverlay {...transcript} onClose={() => setTranscript(null)} />}
      {/* The diff opens IN PLACE of the comparison, as it does for local attempts. */}
      {attempts && !diffView && (
        <AttemptsOverlay
          group={attempts.group}
          runner={attempts.runner}
          onClose={() => setAttempts(null)}
          onViewDiff={(t) => openDiff(attempts.runner, t)}
        />
      )}
      {diffView && (
        <TaskDiffOverlay data={diffView} onClose={() => setDiffView(null)} onMerged={() => setDiffView(null)} />
      )}
    </>
  );
}
