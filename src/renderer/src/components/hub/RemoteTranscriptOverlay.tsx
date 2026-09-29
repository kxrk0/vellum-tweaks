import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { unwrapIpcError } from '@/lib/ipc-error';
import { toast } from '@/lib/toast';
import { historyToTurns } from '@/lib/history';
import { describeToolEvent, iconForTool } from '@/lib/tool-wording';
import { AssistantText } from '@/components/message/AssistantBody';
import { useRemoteFleet } from '@/stores/remote-fleet';
import { useT } from '@/i18n';
import type { ToolCallView } from '@/stores/chat';
import type { HistoryTurn } from '@shared/types';

/**
 * RemoteTranscriptOverlay — a runner's task transcript, read here on the
 * machine that sent it: the brief, the model's prose, and each tool call as
 * one sentence that opens to its output. Read-only; the task's own chat lives
 * on the runner.
 *
 * While the task runs the transcript is fetched again every few seconds, and
 * the view stays pinned to the newest line only if the reader was already
 * there — scrolling up to read an earlier step is not undone by the next poll.
 *
 * Under it, a note to the task: while it runs, read at its next step (the
 * runner's steering queue); once it has finished, a follow-up in the same
 * worktree and branch, the way review notes go back to it.
 */

/** A task's steps take seconds; this is a glance's delay on a loopback tunnel. */
const TRANSCRIPT_POLL_MS = 3_000;
/** How close to the bottom still counts as reading the newest line. */
const PINNED_SLACK_PX = 24;

function ToolRow({ call }: { call: ToolCallView }) {
  const [open, setOpen] = useState(false);
  const Icon = iconForTool(call.name);
  return (
    <div className="vlm-rtx-tool">
      <button
        type="button"
        className={`vlm-rtx-tool-row ${call.isError ? 'is-error' : ''}`}
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
      >
        <Icon size={12} strokeWidth={1.8} aria-hidden className="shrink-0" />
        <span className="min-w-0 flex-1 truncate">{describeToolEvent(call, false)}</span>
      </button>
      {open && call.result !== undefined && <pre className="vlm-rtx-output">{call.result || '—'}</pre>}
    </div>
  );
}

export function RemoteTranscriptOverlay({
  runner,
  taskId,
  chatId,
  onClose,
}: {
  runner: string;
  taskId: string;
  chatId: string;
  onClose: () => void;
}) {
  const tt = useT();
  const task = useRemoteFleet((s) => s.fleets.find((f) => f.runner === runner)?.tasks.find((t) => t.id === taskId));
  const live = task?.status === 'running' || task?.status === 'pending';
  // A pending task has no turn to steer and no finished work to follow up.
  const pending = task?.status === 'pending';
  const [history, setHistory] = useState<HistoryTurn[] | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);

  const sendNote = async (): Promise<void> => {
    const text = note.trim();
    if (!text || pending) return;
    setSending(true);
    try {
      if (live) {
        await window.api.remote.taskTell(runner, taskId, text);
        setNote('');
        toast.success(tt('task.tellSent'));
        return;
      }
      await window.api.remote.sendTask(runner, { prompt: text, followUp: taskId });
      toast.success(tt('remote.followUpSent', { runner }));
      window.dispatchEvent(new CustomEvent('vellum:remote-fleet-changed'));
      onClose();
    } catch (err) {
      toast.error(unwrapIpcError(err));
    } finally {
      setSending(false);
    }
  };

  const load = useCallback(async () => {
    try {
      setHistory(await window.api.remote.taskTranscript(runner, chatId));
      setFailure(null);
    } catch (err) {
      setFailure(unwrapIpcError(err));
    }
  }, [runner, chatId]);

  useEffect(() => {
    void load();
    if (!live) return;
    const timer = window.setInterval(() => void load(), TRANSCRIPT_POLL_MS);
    return () => window.clearInterval(timer);
  }, [load, live]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const view = useMemo(() => (history ? historyToTurns(history) : null), [history]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [view]);

  // The brief is the dialog's title; the transcript's first user turn repeats it.
  const turns = view?.turns ?? [];
  const body = turns[0]?.kind === 'user' ? turns.slice(1) : turns;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60" onClick={onClose}>
      <div
        role="dialog"
        aria-label={task?.prompt ?? tt('remote.transcriptOpen')}
        className="flex max-h-[80vh] w-[720px] max-w-[92vw] flex-col rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] shadow-[var(--shadow-pop)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 border-b border-[var(--border-faint)] px-4 py-3">
          <span
            aria-hidden
            className={`h-1.5 w-1.5 shrink-0 rounded-full ${live ? 'animate-pulse' : ''}`}
            style={{ background: live ? 'var(--warning)' : 'var(--text-muted)' }}
          />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13.5px] text-text-primary" title={task?.prompt}>
              {task?.prompt ?? taskId}
            </div>
            <div className="mt-0.5 text-[11.5px] text-text-muted">{tt('remote.fleetOn', { runner })}</div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 rounded p-1 text-text-muted hover:bg-[var(--bg-elevated)] hover:text-text-secondary"
            aria-label={tt('hub.taskDiffClose')}
          >
            <X size={14} />
          </button>
        </div>
        <div
          ref={scrollRef}
          className="vlm-rtx-body"
          onScroll={(e) => {
            const el = e.currentTarget;
            pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < PINNED_SLACK_PX;
          }}
        >
          {failure && <p className="vlm-rtx-note is-error">{failure}</p>}
          {!failure && view && body.length === 0 && <p className="vlm-rtx-note">{tt('remote.transcriptEmpty')}</p>}
          {body.map((t, i) =>
            t.kind === 'user' ? (
              <blockquote key={i} className="vlm-rtx-user">
                {t.turn.text}
              </blockquote>
            ) : (
              <div key={i} className="vlm-rtx-turn">
                {t.turn.body.map((block, j) =>
                  block.kind === 'text' ? (
                    <AssistantText key={j} text={block.text} streaming={false} />
                  ) : block.kind === 'tools' ? (
                    <div key={j}>
                      {block.ids.map((id) => {
                        const call = view!.toolCalls[id];
                        return call ? <ToolRow key={id} call={call} /> : null;
                      })}
                    </div>
                  ) : null
                )}
              </div>
            )
          )}
        </div>
        <form
          className="vlm-rtx-note-form"
          onSubmit={(e) => {
            e.preventDefault();
            void sendNote();
          }}
        >
          <input
            className="vlm-rtx-note-input"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            disabled={pending || sending}
            placeholder={pending ? tt('remote.followUpWait') : live ? tt('task.tellPlaceholder') : tt('remote.followUpPlaceholder')}
            aria-label={tt('remote.followUpPlaceholder')}
          />
          <button type="submit" className="vlm-rtx-note-send" disabled={pending || sending || !note.trim()}>
            {tt('remote.followUpSend')}
          </button>
        </form>
      </div>
    </div>
  );
}
