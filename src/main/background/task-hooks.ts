import type { BackgroundTaskStatus, HookEvent } from '@shared/types';

/**
 * The slice of a task this reads.
 *
 * `BackgroundTask` is declared in `manager.ts`, which imports this module —
 * naming it here would be a cycle. A narrow structural type is the right
 * shape for a fold anyway, and unlike the CLI bridge's hand-written `*Like`
 * mirrors it cannot drift silently: the call site passes the real tasks, so
 * the compiler checks the two against each other.
 */
export interface TaskLifecycleView {
  id: string;
  status: BackgroundTaskStatus;
  mode: string;
  prompt: string;
  branch?: string;
}

/**
 * Turn a sweep of task state into the two lifecycle hooks.
 *
 * `HookEvent` declares twenty-one events and `HooksTab` offers all of them;
 * `TaskCreated` and `TaskCompleted` were among the twelve with no producer,
 * so a user who wanted something to run when a fleet task finished wrote an
 * automation that silently never did.
 *
 * It is a fold over the whole task map rather than a call at each transition,
 * because `BackgroundManager.broadcastUpdate` is the one place every state
 * change flows through — the file says exactly that about its own persistence
 * sweep — and there are six transitions behind it (dispatch, run, the
 * timeout, two aborts, the boot restore). Wiring each one is six chances to
 * forget the sixth; detecting the EDGE at the chokepoint cannot miss one.
 *
 * `seen` carries the status each task was last announced with. `loadPersisted`
 * seeds it, so the fleet restored at boot does not announce itself as new work
 * the moment the app opens.
 */

const ENDED: ReadonlySet<BackgroundTaskStatus> = new Set([
  'completed',
  'failed',
  'aborted',
]);

export function announceTaskHooks(
  tasks: Iterable<TaskLifecycleView>,
  seen: Map<string, BackgroundTaskStatus>,
  fire: (event: HookEvent, payload: Record<string, unknown>) => void
): void {
  for (const task of tasks) {
    const was = seen.get(task.id);
    seen.set(task.id, task.status);

    // `name` is what `HookManager.matches` probes, so it carries the mode —
    // the same role the agent type plays for a subagent and the tool name
    // plays for PreToolUse. The status rides along for the exact-value
    // fallback, so `matcher: "failed"` works too.
    const payload = {
      name: task.mode,
      id: task.id,
      prompt: task.prompt,
      status: task.status,
      branch: task.branch ?? '',
    };

    if (was === undefined) fire('TaskCreated', payload);
    // A dispatch that throws before it runs is created and ended in one
    // sweep, so this is deliberately not an else.
    if (ENDED.has(task.status) && !(was !== undefined && ENDED.has(was))) {
      fire('TaskCompleted', payload);
    }
  }
}
