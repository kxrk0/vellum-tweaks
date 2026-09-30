import type { ServedFleet } from '../api-server/fleet-routes';
import type { BackgroundManager } from './manager';
import { taskSummary } from './manager';

type FleetManager = Pick<
  BackgroundManager,
  'list' | 'dispatch' | 'taskDiff' | 'taskBundle' | 'abort' | 'tellTask' | 'retryTask' | 'tidyWorktrees' | 'openPRFor' | 'discardTask'
>;

/**
 * The fleet a runner serves, over a real `BackgroundManager`.
 *
 * Every remote task runs in a worktree or not at all: the runner's checkout
 * is the folder it serves, and a task that fell back into it would leave its
 * work where the next task starts from.
 */
export function servedFleet(manager: FleetManager, root: () => string | null): ServedFleet {
  return {
    root,
    list: () => manager.list().map(taskSummary),
    dispatch: async (request) =>
      taskSummary(
        await manager.dispatch({
          prompt: request.prompt,
          mode: request.mode ?? 'agent',
          isolateInWorktree: true,
          requireWorktree: true,
          autoOpenPR: false,
          ...(request.acceptance ? { acceptance: request.acceptance } : {}),
          ...(request.model ? { model: request.model } : {}),
          // Adopts that task's worktree, so isolation is the source's.
          ...(request.followUp ? { resumeTaskId: request.followUp } : {}),
          ...(request.attemptGroup ? { attemptGroup: request.attemptGroup } : {}),
        })
      ),
    diff: (id) => manager.taskDiff(id),
    bundle: (id) => manager.taskBundle(id),
    abort: (id) => {
      const live = manager.list().some((t) => t.id === id && (t.status === 'running' || t.status === 'pending'));
      manager.abort(id);
      return live;
    },
    tell: (id, text) => manager.tellTask(id, text),
    retry: async (id) => taskSummary(await manager.retryTask(id)),
    tidy: () => manager.tidyWorktrees(),
    openPR: (id) => manager.openPRFor(id),
    discard: (id) => manager.discardTask(id),
  };
}
