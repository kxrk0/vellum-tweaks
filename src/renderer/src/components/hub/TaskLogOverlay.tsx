import { useEffect, useRef, useState } from 'react';
import { RotateCcw, X } from 'lucide-react';
import { useBackground } from '@/stores/background';
import { useT } from '@/i18n';
import { toast } from '@/lib/toast';
import { unwrapIpcError } from '@/lib/ipc-error';

/**
 * TaskLogOverlay — live tail of a background task's streamed output.
 * Subscribes to the background store (which already folds `background:output`
 * broadcasts into `recentOutput`, capped at 50 lines by the manager), so the
 * pane streams while the task runs with no IPC wiring of its own.
 *
 * While it runs, a note box under the log talks to it: the note rides the
 * agent's steering queue and shows in the log where it was said.
 */
export function TaskLogOverlay({
  taskId,
  onClose,
}: {
  taskId: string;
  onClose: () => void;
}) {
  const tt = useT();
  const task = useBackground((s) => s.tasks.find((t) => t.id === taskId));
  const preRef = useRef<HTMLPreElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const lines = task?.recentOutput ?? [];

  // Follow the stream: stick to the bottom on every new line.
  useEffect(() => {
    const el = preRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines.length]);

  const live = task && (task.status === 'running' || task.status === 'pending');
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);
  const tell = async (): Promise<void> => {
    const text = note.trim();
    if (!text) return;
    setSending(true);
    try {
      await window.api.background.tell(taskId, text);
      setNote('');
      toast.success(tt('task.tellSent'));
    } catch (err) {
      toast.error(unwrapIpcError(err));
    } finally {
      setSending(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60"
      onClick={onClose}
    >
      <div
        className="flex max-h-[70vh] w-[720px] max-w-[92vw] flex-col rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] shadow-[var(--shadow-pop)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 border-b border-[var(--border-faint)] px-4 py-3">
          <span
            aria-hidden
            className={`h-1.5 w-1.5 shrink-0 rounded-full ${live ? 'animate-pulse' : ''}`}
            style={{ background: live ? 'var(--warning)' : 'var(--text-muted)' }}
          />
          <div className="min-w-0 flex-1 truncate text-[13.5px] text-text-primary" title={task?.prompt}>
            {task?.prompt ?? taskId}
          </div>
          {task && (task.status === 'failed' || task.status === 'aborted') && !task.retried && (
            <button
              type="button"
              onClick={() => {
                window.api.background
                  .retry(taskId)
                  .then(() => {
                    toast.success(tt('task.retried'));
                    onClose();
                  })
                  .catch((err: unknown) => toast.error(unwrapIpcError(err)));
              }}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 py-1.5 text-[12px] font-medium text-text-secondary hover:text-text-primary"
            >
              <RotateCcw size={13} aria-hidden />
              {tt('task.retry')}
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 rounded p-1 text-text-muted hover:bg-[var(--bg-elevated)] hover:text-text-secondary"
            aria-label={tt('hub.taskDiffClose')}
          >
            <X size={14} />
          </button>
        </div>
        <pre
          ref={preRef}
          className="min-h-[200px] flex-1 overflow-auto whitespace-pre-wrap px-4 py-3 font-mono text-[11.5px] leading-[1.55] text-text-secondary"
        >
          {lines.length > 0 ? lines.join('\n') : tt('hub.taskLogEmpty')}
        </pre>
        {task?.status === 'running' && (
          <form
            className="vlm-rtx-note-form"
            onSubmit={(e) => {
              e.preventDefault();
              void tell();
            }}
          >
            <input
              className="vlm-rtx-note-input"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              disabled={sending}
              placeholder={tt('task.tellPlaceholder')}
              aria-label={tt('task.tellPlaceholder')}
            />
            <button type="submit" className="vlm-rtx-note-send" disabled={sending || !note.trim()}>
              {tt('remote.followUpSend')}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
