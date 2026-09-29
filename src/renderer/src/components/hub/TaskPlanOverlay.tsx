import { useCallback, useEffect, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { useBackground } from '@/stores/background';
import { useT } from '@/i18n';
import type { TranslationKey } from '@/i18n/en';
import { toast } from '@/lib/toast';
import { unwrapIpcError } from '@/lib/ipc-error';
import { planOrder, stepState, type StepState } from '@shared/task-plan';
import type { BackgroundTaskSummary, TaskPlan, TaskPlanNode } from '@shared/types';
import { AcceptanceList } from './AcceptanceList';

/**
 * A task plan as a tree: every step with what it builds on, its brief and its
 * done-when bar. Two moments, one card. A DRAFT is read and started — nothing
 * runs before the user presses Start. A started plan shows each step's state
 * from its fleet task, and merges every step, parents first, once all are done.
 *
 * Opened by `vlm:open-task-plan` with `{ draft }` (from /plan-tasks) or
 * `{ planId }` (from the Tasks row or "Needs you").
 */

export type TaskPlanOpenDetail = { draft: TaskPlan } | { planId: string };

const STATE_KEY: Record<StepState | 'merged', TranslationKey> = {
  waiting: 'taskplan.state.waiting',
  running: 'taskplan.state.running',
  done: 'taskplan.state.done',
  unmet: 'taskplan.state.unmet',
  failed: 'taskplan.state.failed',
  stopped: 'taskplan.state.stopped',
  merged: 'taskplan.state.merged',
};

function depthOf(node: TaskPlanNode, nodes: readonly TaskPlanNode[]): number {
  let depth = 0;
  for (let at = node; at.parent; depth++) {
    const up = nodes.find((n) => n.id === at.parent);
    if (!up) break;
    at = up;
  }
  return depth;
}

/** The newest task for a step, if it has one. */
function taskFor(tasks: readonly BackgroundTaskSummary[], planId: string, nodeId: string): BackgroundTaskSummary | undefined {
  return tasks.filter((t) => t.planId === planId && t.planNode === nodeId).sort((a, b) => b.createdAt - a.createdAt)[0];
}

export function TaskPlanOverlay() {
  const tt = useT();
  const tasks = useBackground((s) => s.tasks);
  const [draft, setDraft] = useState<TaskPlan | null>(null);
  const [planId, setPlanId] = useState<string | null>(null);
  const [plans, setPlans] = useState<TaskPlan[]>([]);
  const [busy, setBusy] = useState(false);

  const close = useCallback(() => {
    setDraft(null);
    setPlanId(null);
  }, []);

  useEffect(() => {
    const onOpen = (e: Event): void => {
      const detail = (e as CustomEvent<TaskPlanOpenDetail>).detail;
      if ('draft' in detail) {
        setDraft(detail.draft);
        setPlanId(null);
      } else {
        setDraft(null);
        setPlanId(detail.planId);
      }
    };
    window.addEventListener('vlm:open-task-plan', onOpen);
    return () => window.removeEventListener('vlm:open-task-plan', onOpen);
  }, []);

  // The started plans, re-read whenever the fleet moves: a step's state is
  // its task's, and the store only knows the plan's shape.
  useEffect(() => {
    if (!planId) return;
    let live = true;
    window.api.taskPlans
      .list()
      .then((list) => live && setPlans(list))
      .catch((err: unknown) => toast.error(unwrapIpcError(err)));
    return () => {
      live = false;
    };
  }, [planId, tasks]);

  useEffect(() => {
    if (!draft && !planId) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [draft, planId, close]);

  const plan = draft ?? plans.find((p) => p.id === planId) ?? null;
  const ordered = useMemo(() => (plan ? planOrder(plan.nodes) : []), [plan]);
  if (!plan) return null;

  const started = !draft;
  const stepOf = (node: TaskPlanNode): { task?: BackgroundTaskSummary; state: StepState | 'merged' } => {
    if (!started) return { state: 'waiting' };
    const task = taskFor(tasks, plan.id, node.id);
    return { ...(task ? { task } : {}), state: task?.landed ? 'merged' : stepState(task) };
  };
  const states = ordered.map((n) => stepOf(n).state);
  const mergeable = started && states.every((s) => s === 'done' || s === 'merged') && states.some((s) => s === 'done');

  const start = async (): Promise<void> => {
    setBusy(true);
    try {
      const saved = await window.api.taskPlans.start(plan);
      toast.success(tt('taskplan.started', { count: saved.nodes.length }));
      setDraft(null);
      setPlanId(saved.id);
      window.dispatchEvent(new CustomEvent('vellum:open-tasks-panel'));
    } catch (err) {
      toast.error(unwrapIpcError(err));
    } finally {
      setBusy(false);
    }
  };

  const mergeAll = async (): Promise<void> => {
    setBusy(true);
    try {
      const { merged } = await window.api.taskPlans.mergeAll(plan.id);
      toast.success(tt('taskplan.merged', { count: merged }));
    } catch (err) {
      toast.error(unwrapIpcError(err));
    } finally {
      setBusy(false);
    }
  };

  const titleOf = (id: string | null): string => plan.nodes.find((n) => n.id === id)?.title ?? '';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div role="dialog" aria-modal="true" aria-labelledby="vlm-taskplan-title" className="vlm-taskplan-panel">
        <div className="vlm-attempts-head">
          <div className="min-w-0 flex-1">
            <h2 id="vlm-taskplan-title" className="vlm-attempts-brief" title={plan.request}>
              {plan.request}
            </h2>
            <p className="vlm-attempts-sub">
              {tt('taskplan.steps', { count: plan.nodes.length })}
              {plan.draftedBy ? ` · ${tt('taskplan.draftedBy', { model: plan.draftedBy })}` : ''}
            </p>
          </div>
          <button type="button" onClick={close} className="vlm-mcp-icon-btn" aria-label={tt('hub.taskDiffClose')}>
            <X size={14} aria-hidden />
          </button>
        </div>
        <ol className="vlm-taskplan-steps">
          {ordered.map((node) => {
            const { task, state } = stepOf(node);
            return (
              <li
                key={node.id}
                className={`vlm-taskplan-step is-${state}${node.parent ? ' has-parent' : ''}`}
                style={{ ['--depth' as string]: depthOf(node, plan.nodes) }}
              >
                <div className="vlm-taskplan-step-head">
                  <span className="vlm-taskplan-step-title">{node.title}</span>
                  {started && <span className="vlm-taskplan-step-state">{tt(STATE_KEY[state])}</span>}
                </div>
                {node.parent && <p className="vlm-taskplan-step-parent">{tt('taskplan.buildsOn', { title: titleOf(node.parent) })}</p>}
                <p className="vlm-taskplan-step-brief" title={node.brief}>
                  {node.brief}
                </p>
                {task?.acceptance ? (
                  <AcceptanceList results={task.acceptance} compact />
                ) : node.done.length > 0 ? (
                  <AcceptanceList results={node.done.map((command) => ({ command, status: 'pending' as const }))} compact />
                ) : null}
                {task?.branch && !task.landed && (
                  <button
                    type="button"
                    className="vlm-attempts-btn vlm-taskplan-step-diff"
                    onClick={() => {
                      close();
                      window.dispatchEvent(new CustomEvent('vellum:open-task-diff', { detail: { taskId: task.id } }));
                    }}
                  >
                    {tt('attempts.viewDiff')}
                  </button>
                )}
              </li>
            );
          })}
        </ol>
        <div className="vlm-taskplan-foot">
          <p className="vlm-attempts-foot">{started ? tt('taskplan.progressNote') : tt('taskplan.reviewNote')}</p>
          {started ? (
            <button type="button" className="vlm-attempts-btn is-primary" disabled={!mergeable || busy} onClick={() => void mergeAll()}>
              {tt('taskplan.mergeAll')}
            </button>
          ) : (
            <>
              <button type="button" className="vlm-attempts-btn" onClick={close}>
                {tt('common.cancel')}
              </button>
              <button type="button" className="vlm-attempts-btn is-primary" disabled={busy} onClick={() => void start()}>
                {tt('taskplan.start')}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
