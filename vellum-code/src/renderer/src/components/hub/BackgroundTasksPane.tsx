/**
 * BackgroundTasksPane — Hub sidebar pane listing all dispatched background
 * tasks (running, completed, failed, aborted).
 *
 * Data flows entirely through the `useBackground` Zustand store, which is
 * bootstrapped once in App.tsx via `bootstrapBackground()`. On mount we
 * call `window.api.background.list()` directly so the pane always opens
 * with a fresh snapshot regardless of when App.tsx last polled.
 *
 * Layout mirrors the PrSidebar pattern: a self-contained scrolling pane
 * inserted inline into the Hub sidebar by HubSidebar.tsx.
 */

import { useEffect, type ReactElement } from 'react';
import { ListTodo } from 'lucide-react';
import { useBackground } from '@/stores/background';
import { BackgroundTaskRow } from '@/components/chat/BackgroundTaskRow';

// ── Component ─────────────────────────────────────────────────────────────────

export function BackgroundTasksPane(): ReactElement {
  const tasks = useBackground((s) => s.tasks);
  const setTasks = useBackground((s) => s.setTasks);

  // Refresh the store snapshot whenever the pane opens.
  useEffect(() => {
    const api = window.api?.background;
    if (!api?.list) return;
    void api.list().then(setTasks).catch(() => undefined);
  }, [setTasks]);

  const activeCount = tasks.filter(
    (t) => t.status === 'running' || t.status === 'pending'
  ).length;

  // Sort: running first, then pending, then completed/failed/aborted by
  // creation time descending so newest appear at the top of each group.
  const sorted = [...tasks].sort((a, b) => {
    const rank = (s: string): number => {
      if (s === 'running') return 0;
      if (s === 'pending') return 1;
      return 2;
    };
    const dr = rank(a.status) - rank(b.status);
    if (dr !== 0) return dr;
    return b.createdAt - a.createdAt;
  });

  return (
    <div className="vlm-hub-tasks-pane">
      {/* Header */}
      <div className="vlm-hub-tasks-pane__header">
        <ListTodo className="vlm-hub-tasks-pane__header-icon" strokeWidth={1.6} />
        <span className="vlm-hub-tasks-pane__title">Background Tasks</span>
        {activeCount > 0 && (
          <span className="vlm-hub-tasks-pane__count">{activeCount}</span>
        )}
      </div>

      {/* Body */}
      {sorted.length === 0 ? (
        <div className="vlm-hub-tasks-pane__empty">
          No background tasks running.
        </div>
      ) : (
        <div className="vlm-hub-tasks-pane__list">
          {sorted.map((task) => (
            <BackgroundTaskRow key={task.id} task={task} />
          ))}
        </div>
      )}
    </div>
  );
}
