import { useMemo } from 'react';
import { useBackground } from '@/stores/background';
import { useChatSessions } from '@/stores/chat-sessions';
import { taskDotColor, taskElapsed, activitySentence } from '@/components/hub/TasksSection';
import { useT } from '@/i18n';
import type { BackgroundTaskSummary } from '@shared/types';

/**
 * The tasks this chat sent off, above its composer — Codex keeps a task in
 * the thread that started it. Each row says where the task is (its current
 * step while it runs) and opens it: the diff once it has work, the log
 * otherwise. A task leaves once its work has landed, been set aside or been
 * retried; the sidebar keeps the whole fleet.
 */

/** Past this, the dock is the fleet list again; the sidebar has the rest. */
const MAX_DOCKED_TASKS = 4;

function stillHere(t: BackgroundTaskSummary): boolean {
  return !t.landed && !t.discarded && !t.retried;
}

export function ChatTasksDock() {
  const tt = useT();
  const chatId = useChatSessions((s) => s.activeChatId);
  const tasks = useBackground((s) => s.tasks);
  const mine = useMemo(
    () =>
      chatId
        ? tasks
            .filter((t) => t.originChatId === chatId && stillHere(t))
            .sort((a, b) => b.createdAt - a.createdAt)
            .slice(0, MAX_DOCKED_TASKS)
        : [],
    [tasks, chatId]
  );
  if (mine.length === 0) return null;

  const open = (t: BackgroundTaskSummary): void => {
    const withWork = t.status === 'completed' && !!t.branch;
    window.dispatchEvent(new CustomEvent(withWork ? 'vellum:open-task-diff' : 'vellum:open-task-log', { detail: { taskId: t.id } }));
  };

  return (
    <section className="vlm-chat-tasks" aria-label={tt('chatTasks.title')}>
      {mine.map((t) => {
        const live = t.status === 'running' || t.status === 'pending';
        const where = live
          ? t.queued
            ? tt('task.queued')
            : t.activity
              ? activitySentence(t.activity)
              : taskElapsed(t)
          : tt(t.status === 'completed' ? 'chatTasks.ready' : 'chatTasks.stopped');
        return (
          <button key={t.id} type="button" className="vlm-chat-tasks-row" onClick={() => open(t)} title={t.prompt}>
            <span
              aria-hidden
              className={`vlm-chat-tasks-dot${live ? ' animate-pulse' : ''}`}
              style={{ background: taskDotColor(t.status) }}
            />
            <span className="vlm-chat-tasks-title">{t.prompt}</span>
            <span className="vlm-chat-tasks-where">{where}</span>
          </button>
        );
      })}
    </section>
  );
}
