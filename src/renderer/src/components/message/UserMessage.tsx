import React, { memo, useCallback, useEffect, useRef, useState } from 'react';
import {
  Copy,
  Check,
  Pencil,
  GitFork,
  RotateCcw,
  History
} from 'lucide-react';
import type { FileChangeSummary } from '@shared/types';
import type { UserTurn } from '@/stores/chat';
import { useChat } from '@/stores/chat';
import { useChatSessions } from '@/stores/chat-sessions';
import { openSession } from '../hub/ProjectsSection';
import { useSnapshots } from '@/stores/snapshots';
import { historyToTurns } from '@/lib/history';
import { toast } from '@/lib/toast';
import { t, useT, pluralKey } from '@/i18n';
import { ImageLightbox } from './ImageLightbox';

/** How many changed paths the rewind confirm lists before it counts the rest.
 *  Enough to recognise the work being undone, short enough to stay a confirm.
 */
const REWIND_FILES_SHOWN = 6;

/**
 * User bubble — split out of MessageBubble (slice 5 of the file split):
 * right-aligned bubble with hover copy/edit/fork/rewind actions, inline
 * edit-and-resubmit, and snapshot-restore markers.
 */

/* === User bubble — right-aligned, hover reveals edit + fork actions = */

function UserMessageInner({ turn, turnIndex }: { turn: UserTurn; turnIndex: number }) {
  const tt = useT();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(turn.text);
  const [copied, setCopied] = useState(false);
  const [rewindConfirm, setRewindConfirm] = useState(false);
  const [rewinding, setRewinding] = useState(false);
  const [forkConfirm, setForkConfirm] = useState(false);
  const [forking, setForking] = useState(false);
  const [snapshotConfirm, setSnapshotConfirm] = useState(false);
  const [restoring, setRestoring] = useState(false);
  /**
   * What restoring would actually change — null while it is being read.
   *
   * The confirm used to state the SNAPSHOT'S OWN SIZE ("restore 412 files"),
   * which is not the question. Rewinding a 412-file snapshot might touch two
   * files or two hundred; the number the reader needs is how much of their
   * tree is about to move. `Snapshots.Compare` has answered exactly that since
   * it was written and had no caller anywhere in the renderer.
   */
  const [changes, setChanges] = useState<FileChangeSummary[] | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const editTurnAt = useChat((s) => s.editTurnAt);
  const loadTurns = useChat((s) => s.loadTurns);
  const setActiveChatId = useChatSessions((s) => s.setActiveChatId);
  const activeChatId = useChatSessions((s) => s.activeChatId);
  const bootstrapSnapshots = useSnapshots((s) => s.bootstrap);
  const refreshSnapshots = useSnapshots((s) => s.refresh);
  // Exact-match: only show the snapshot marker when this turn has its own snapshot.
  const snapshotByChat = useSnapshots((s) => s.byChat);
  const exactSnapshot = activeChatId
    ? (snapshotByChat[activeChatId] ?? []).find(
        (snap) => snap.kind === 'checkpoint' && snap.turnIndex === turnIndex
      ) ?? null
    : null;
  /**
   * The baseline the comparison runs against: the newest snapshot, which is
   * the tree as it stood after the last turn.
   *
   * Not a fresh capture. Capturing to render a preview for a decision the
   * reader may cancel writes a snapshot per glance, and on a large repository
   * that is real work for a question that two existing rows already answer.
   * What it costs is precision if the reader has edited their own files since
   * the last turn — and what the confirm claims is what the AGENT did since
   * this message, which is the thing being thrown away.
   */
  const newestSnapshot = activeChatId
    ? (snapshotByChat[activeChatId] ?? []).reduce<typeof exactSnapshot>(
        (best, snap) => (best === null || snap.turnIndex > best.turnIndex ? snap : best),
        null
      )
    : null;

  // Read the diff when the confirm opens, not on every render of every bubble.
  useEffect(() => {
    if (!snapshotConfirm || !exactSnapshot || !newestSnapshot) return;
    if (newestSnapshot.id === exactSnapshot.id) { setChanges([]); return; }
    let alive = true;
    setChanges(null);
    void window.api.snapshots
      ?.compare(exactSnapshot.id, newestSnapshot.id)
      .then((c) => { if (alive) setChanges(c); })
      // A comparison that cannot be read is not a reason to block the rewind;
      // the confirm falls back to naming the snapshot.
      .catch(() => { if (alive) setChanges([]); });
    return () => { alive = false; };
  }, [snapshotConfirm, exactSnapshot, newestSnapshot]);

  // Auto-size textarea on mount + content change.
  useEffect(() => {
    if (!editing || !textareaRef.current) return;
    const el = textareaRef.current;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, [editing, draft]);

  const cancelEdit = useCallback(() => {
    setDraft(turn.text);
    setEditing(false);
  }, [turn.text]);

  const submitEdit = useCallback(async () => {
    const trimmed = draft.trim();
    if (!trimmed || trimmed === turn.text) {
      cancelEdit();
      return;
    }
    // Optimistically update the UI before main responds.
    editTurnAt(turnIndex, trimmed);
    setEditing(false);
    await window.api.chat.editAndResubmit(turnIndex, trimmed);
  }, [draft, turn.text, turnIndex, editTurnAt, cancelEdit]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (e.key === 'Escape') {
        cancelEdit();
        return;
      }
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        void submitEdit();
      }
    },
    [cancelEdit, submitEdit]
  );

  const handleForkConfirm = useCallback(async () => {
    setForking(true);
    try {
      const newChatId = await window.api.chat.fork(turnIndex);
      if (!newChatId) {
        toast.error(t('msg.forkNoSession'));
        return;
      }
      await openSession(newChatId, loadTurns, setActiveChatId);
      toast.success(t('msg.forked'));
    } catch {
      toast.error(t('msg.forkFailed'));
    } finally {
      setForking(false);
      setForkConfirm(false);
    }
  }, [turnIndex, loadTurns, setActiveChatId]);

  // Bootstrap snapshots for this chat when the button is first shown.
  useEffect(() => {
    if (activeChatId) void bootstrapSnapshots(activeChatId);
  }, [activeChatId, bootstrapSnapshots]);

  // Checkpoint rewind — files AND transcript. Restoring files alone left the
  // conversation (and the agent's own memory) describing edits that no longer
  // existed, so the next turn reasoned from a tree that had moved underneath
  // it. Main rolls all three back together; the timeline reloads to match.
  const handleRewindConfirm = useCallback(async () => {
    if (!activeChatId) return;
    setRewinding(true);
    try {
      const result = await window.api.chat.rewindTo(turnIndex);
      if (!result.ok) {
        toast.error(
          result.reason === 'busy'
            ? t('msg.rewindBusy')
            : result.reason === 'no-snapshot'
              ? t('msg.rewindNoSnapshot')
              : t('msg.rewindFailed')
        );
        return;
      }
      const history = await window.api.chatSessions.getHistory(activeChatId);
      const { turns, toolCalls } = historyToTurns(history);
      loadTurns(turns, toolCalls);
      await refreshSnapshots(activeChatId);
      toast.success(t('msg.rewound', { count: result.restored, deleted: result.deleted }));
    } catch {
      toast.error(t('msg.rewindFailed'));
    } finally {
      setRewinding(false);
      setRewindConfirm(false);
    }
  }, [activeChatId, turnIndex, loadTurns, refreshSnapshots]);

  const handleSnapshotRestore = useCallback(async () => {
    if (!exactSnapshot) {
      setSnapshotConfirm(false);
      return;
    }
    setRestoring(true);
    try {
      const result = await window.api.snapshots?.restore(exactSnapshot.id);
      toast.success(
        result
          ? t(pluralKey('msg.restored', result.restored), {
              count: result.restored,
              deleted: result.deleted,
            })
          : t('msg.workspaceRestored')
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('msg.restoreFailed'));
    } finally {
      setRestoring(false);
      setSnapshotConfirm(false);
    }
  }, [exactSnapshot]);

  return (
    // The prompt takes the column (user call 2026-09-14, with the reference):
    // a shrink-to-fit pill pushed right made a one-word message a chip in the
    // corner and a long one a ragged block, so two messages in the same
    // conversation sat on different axes. Full width, text from the left —
    // the same edge the answer below it starts on. (This reverses the
    // right-aligned pill of 2026-07-06.)
    <div className="vlm-user-message-wrapper flex">
      <div className="vlm-user-message-bubble w-full whitespace-pre-wrap px-3.5 py-2 text-[13.5px] leading-[1.55] text-text-primary">
        {/* Hover action row */}
        <div className="vlm-user-message-actions" aria-hidden="true">
          <button
            type="button"
            className="vlm-user-action-btn"
            title={copied ? tt('common.copied') : tt('msg.copy')}
            aria-label={tt('msg.copy')}
            onClick={() => {
              void navigator.clipboard.writeText(turn.text).then(() => {
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              });
            }}
          >
            {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
          </button>
          <button
            type="button"
            className="vlm-user-action-btn"
            title={tt('msg.edit')}
            aria-label={tt('msg.edit')}
            onClick={() => { setDraft(turn.text); setEditing(true); }}
          >
            <Pencil className="h-3 w-3" />
          </button>
          <button
            type="button"
            className="vlm-user-action-btn"
            title={tt('msg.fork')}
            aria-label={tt('msg.fork')}
            onClick={() => setForkConfirm(true)}
          >
            <GitFork className="h-3 w-3" />
          </button>
          {exactSnapshot && (
            <button
              type="button"
              className="vlm-snapshot-marker-btn vlm-user-action-btn"
              title={tt('msg.snapshotTitle')}
              aria-label={tt('msg.snapshotAria')}
              onClick={() => setSnapshotConfirm(true)}
            >
              <History className="h-3 w-3" />
            </button>
          )}
          <button
            type="button"
            className="vlm-rewind-btn vlm-user-action-btn"
            title={tt('msg.rewindTitle')}
            aria-label={tt('msg.rewindTitle')}
            onClick={() => setRewindConfirm(true)}
          >
            <RotateCcw className="h-3 w-3" />
          </button>
        </div>

        {/* Inline rewind confirm overlay */}
        {rewindConfirm && (
          <div className="vlm-rewind-confirm" role="alertdialog" aria-label={tt('msg.rewindConfirmAria')}>
            <p className="vlm-rewind-confirm-text">
              {tt('msg.rewindConfirm')}
            </p>
            <div className="vlm-rewind-confirm-actions">
              <button
                type="button"
                className="vlm-rewind-confirm-cancel"
                onClick={() => setRewindConfirm(false)}
                disabled={rewinding}
              >
                {tt('common.cancel')}
              </button>
              <button
                type="button"
                className="vlm-rewind-confirm-ok"
                onClick={() => { void handleRewindConfirm(); }}
                disabled={rewinding}
              >
                {rewinding ? tt('msg.rewinding') : tt('msg.rewind')}
              </button>
            </div>
          </div>
        )}

        {/* Inline fork confirm overlay */}
        {forkConfirm && (
          <div className="vlm-fork-confirm" role="alertdialog" aria-label={tt('msg.forkConfirmAria')}>
            <p className="vlm-fork-confirm-text">
              {tt('msg.forkConfirm')}
            </p>
            <div className="vlm-fork-confirm-actions">
              <button
                type="button"
                className="vlm-fork-confirm-cancel"
                onClick={() => setForkConfirm(false)}
                disabled={forking}
              >
                {tt('common.cancel')}
              </button>
              <button
                type="button"
                className="vlm-fork-confirm-ok"
                onClick={() => { void handleForkConfirm(); }}
                disabled={forking}
              >
                {forking ? tt('msg.forking') : tt('msg.forkAction')}
              </button>
            </div>
          </div>
        )}

        {/* Inline snapshot restore confirm overlay */}
        {snapshotConfirm && exactSnapshot && (
          <div className="vlm-snapshot-confirm" role="alertdialog" aria-label={tt('msg.snapshotConfirmAria')}>
            {/* What the rewind will DO, when it is known. The snapshot's own
                size is the fallback — it was the whole message before, and it
                answers a different question. */}
            <p className="vlm-snapshot-confirm-text">
              {changes === null
                ? tt('msg.rewindReading')
                : changes.length === 0
                  ? tt('msg.rewindNoChanges')
                  : tt(pluralKey('msg.rewindWillChange', changes.length), { count: changes.length })}
            </p>
            {changes !== null && changes.length > 0 && (
              <ul className="vlm-snapshot-confirm-files">
                {changes.slice(0, REWIND_FILES_SHOWN).map((c) => (
                  <li key={c.path} data-change={c.change}>
                    <span className="vlm-snapshot-confirm-mark" aria-hidden>
                      {c.change === 'added' ? '+' : c.change === 'deleted' ? '−' : '~'}
                    </span>
                    {c.path}
                  </li>
                ))}
                {changes.length > REWIND_FILES_SHOWN && (
                  <li className="vlm-snapshot-confirm-more">
                    {t('msg.rewindMoreFiles', { count: changes.length - REWIND_FILES_SHOWN })}
                  </li>
                )}
              </ul>
            )}
            <div className="vlm-snapshot-confirm-actions">
              <button
                type="button"
                className="vlm-snapshot-confirm-no"
                onClick={() => setSnapshotConfirm(false)}
                disabled={restoring}
              >
                {tt('common.cancel')}
              </button>
              <button
                type="button"
                className="vlm-snapshot-confirm-yes"
                onClick={() => { void handleSnapshotRestore(); }}
                disabled={restoring}
              >
                {restoring ? tt('msg.restoring') : tt('msg.restore')}
              </button>
            </div>
          </div>
        )}

        {editing ? (
          <div className="vlm-user-message-edit">
            <textarea
              ref={textareaRef}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={handleKeyDown}
              className="vlm-user-edit-textarea"
              rows={1}
            />
            <div className="vlm-user-edit-footer">
              <button type="button" className="vlm-user-edit-cancel" onClick={cancelEdit}>
                {tt('common.cancel')}
              </button>
              <button
                type="button"
                className="vlm-user-edit-submit"
                onClick={() => { void submitEdit(); }}
              >
                {tt('common.send')}
              </button>
            </div>
          </div>
        ) : (
          <>
            {turn.images && turn.images.length > 0 && (
              <UserAttachedImages images={turn.images} />
            )}
            {turn.text && <UserTextBody text={turn.text} />}
          </>
        )}
      </div>
    </div>
  );
}

/**
 * What the reader attached, shown as what it is.
 *
 * The composer renders a thumbnail the moment an image is dropped in, and
 * the bubble replaced it with the string "[image: image.png]" — so the
 * message that went looked like a message about a file rather than a message
 * with a picture in it. A file attachment keeps its name: its text was folded
 * into the prompt and there is nothing to look at.
 */
function UserAttachedImages({ images }: { images: NonNullable<UserTurn['images']> }) {
  const [zoomed, setZoomed] = useState<number | null>(null);
  const shown = zoomed !== null ? images[zoomed] : undefined;
  return (
    <>
      <div className="vlm-user-shots">
        {images.map((img, i) => (
          <button
            key={i}
            type="button"
            className="vlm-user-shot"
            onClick={() => setZoomed(i)}
            title={img.name}
            aria-label={img.name ?? `attachment ${i + 1}`}
          >
            <img
              src={`data:${img.mediaType};base64,${img.base64}`}
              alt={img.name ?? ''}
              className="vlm-user-shot-img"
              loading="lazy"
            />
          </button>
        ))}
      </div>
      {shown && (
        <ImageLightbox
          src={`data:${shown.mediaType};base64,${shown.base64}`}
          alt={shown.name ?? 'attachment'}
          onClose={() => setZoomed(null)}
        />
      )}
    </>
  );
}

/**
 * Where a long prompt stops showing itself.
 *
 * A task brief runs to twenty lines and the reader has already read it — it
 * is theirs. Standing in full it pushed the answer off the screen (user
 * screenshot 2026-09-14, pointing at the seventh line). Seven lines is enough
 * to recognise which prompt this is; the rest is one click away.
 */
const USER_FOLD_THRESHOLD = 10;
const USER_FOLD_HEAD = 7;

/**
 * Long pastes (fenced code, logs) turned the user bubble into a wall —
 * fold anything past the threshold behind an expander. Copy/edit keep
 * operating on the full text; only the visual body folds.
 */
function UserTextBody({ text }: { text: string }) {
  const tt = useT();
  const [expanded, setExpanded] = useState(false);
  const lines = text.split('\n');
  if (expanded || lines.length <= USER_FOLD_THRESHOLD) return <>{text}</>;
  const hidden = lines.length - USER_FOLD_HEAD;
  // The fade IS the control (user call 2026-09-14: no mono-caps label here).
  // "12 lines hidden" set in a monospace micro-font under a paragraph was a
  // second voice in the bubble saying what the soft edge already says. The
  // whole clipped block opens on click; the count lives in the accessible
  // name, where it costs the page nothing and still answers a screen reader.
  const label = tt(pluralKey('msg.linesHidden', hidden), { count: hidden });
  return (
    <button
      type="button"
      className="vlm-user-clip"
      title={label}
      aria-label={label}
      onClick={() => setExpanded(true)}
    >
      {lines.slice(0, USER_FOLD_HEAD).join('\n')}
    </button>
  );
}


function UserMessageOuter(props: { turn: UserTurn; turnIndex: number }) {
  return <UserMessageInner {...props} />;
}

/**
 * UserMessage is memoized: ChatTimeline re-renders on every store update
 * (new chunks arriving, etc), but a stable turn object should NOT cause
 * every prior message to re-render. Compare turn refs + turnIndex.
 */
export const UserMessage = memo(
  UserMessageOuter,
  (a, b) => a.turn === b.turn && a.turnIndex === b.turnIndex
);
