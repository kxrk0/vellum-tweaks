// @vitest-environment node
import { describe, it, expect, beforeEach, vi } from 'vitest';

/** A clicked notification lands on its task: the diff when it finished, the log when it failed. */

const events: Array<{ type: string; detail: unknown }> = [];
beforeEach(() => {
  events.length = 0;
  const target = new EventTarget();
  target.addEventListener = ((type: string, _l: unknown) => void type) as never;
  vi.stubGlobal(
    'window',
    Object.assign(target, {
      dispatchEvent: (e: Event) => {
        events.push({ type: e.type, detail: (e as CustomEvent).detail });
        return true;
      },
    })
  );
});

const { openNotificationTarget } = await import('./HubSidebar');

describe('openNotificationTarget', () => {
  it('opens a finished task’s diff and a failed task’s log', () => {
    openNotificationTarget({ kind: 'task', taskId: 't1', failed: false });
    openNotificationTarget({ kind: 'task', taskId: 't2', failed: true });
    expect(events).toEqual([
      { type: 'vellum:open-tasks-panel', detail: null },
      { type: 'vellum:open-task-diff', detail: { taskId: 't1' } },
      { type: 'vellum:open-tasks-panel', detail: null },
      { type: 'vellum:open-task-log', detail: { taskId: 't2' } },
    ]);
  });

  it('opens a runner’s task where its transcript lives', () => {
    openNotificationTarget({ kind: 'remote-task', runner: 'box', taskId: 't3' });
    expect(events).toEqual([{ type: 'vellum:open-remote-task', detail: { runner: 'box', taskId: 't3' } }]);
  });
});
