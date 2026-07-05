import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { MessageSquare, MessageSquarePlus, CornerUpLeft, Pencil, Archive, ArchiveRestore, Copy, Trash2, Pin, PinOff, Square } from 'lucide-react';
import { useChatSessions } from '@/stores/chat-sessions';
import { useChat } from '@/stores/chat';
import { usePinnedChats } from '@/stores/pinned-chats';
import type { ChatSession } from '@shared/types';
import { ChatRowMenu, type ChatRowMenuItem } from './ChatRowMenu';
import { RenameInput } from '@/components/chat/ChatSessionStrip';
import { deleteChatSession } from '@/components/chat/session-actions';
import { confirm } from '@/components/ConfirmDialog';
import { t, useT } from '@/i18n';

function timeAgo(ts: number): string {
  const diff = Date.now() - ts;
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 1) return t('time.justNow');
  if (minutes < 60) return t('time.minutesAgo', { count: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t('time.hoursAgo', { count: hours });
  const days = Math.floor(hours / 24);
  if (days < 7) return t('time.daysAgo', { count: days });
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

interface MenuState {
  id: string;
  x: number;
  y: number;
}

interface Props {
  /** Sessions to render — already filtered and sorted by the caller. */
  sessions: ChatSession[];
  activeChatId: string | null;
  /** Left-click / Enter on a row: open the session. */
  onSelect: (id: string) => void;
  /** Rendered as the last child inside the <ul> (e.g. a "Show N more" row). */
  footer?: ReactNode;
  /** Rendered as a single muted <li> when there are no sessions. Omit to
   *  collapse the list to nothing instead. */
  emptyLabel?: string;
}

/**
 * Renders the chat-session rows shown in the Hub sidebar (under a project,
 * the standalone "Chats" group, or the "Archived" group). Owns the
 * right-click context menu — Rename / Archive·Unarchive / Copy session ID /
 * Delete — and the inline rename input.
 */
export function ChatRowList({ sessions, activeChatId, onSelect, footer, emptyLabel }: Props) {
  const tt = useT();
  const removeSession = useChatSessions((s) => s.removeSession);
  const updateSession = useChatSessions((s) => s.updateSession);
  const runningIds = useChatSessions((s) => s.runningIds);
  const liveTails = useChatSessions((s) => s.liveTails);
  const resetChat = useChat((s) => s.resetChat);
  const pinned = usePinnedChats((s) => s.pinned);
  const togglePin = usePinnedChats((s) => s.toggle);

  const [menu, setMenu] = useState<MenuState | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);

  // Pinned sessions float to the top while preserving the caller's relative
  // order among each group (pinned / unpinned).
  const orderedSessions = useMemo(() => {
    if (pinned.size === 0) return sessions;
    const pinnedList: ChatSession[] = [];
    const restList: ChatSession[] = [];
    for (const s of sessions) {
      if (pinned.has(s.id)) pinnedList.push(s);
      else restList.push(s);
    }
    return [...pinnedList, ...restList];
  }, [sessions, pinned]);

  const handleDelete = useCallback(async (id: string) => {
    if (!window.api?.chatSessions) return;
    const sess = sessions.find((s) => s.id === id);
    const title = sess?.title || t('hub.thisChat');
    const ok = await confirm({
      title: t('hub.deleteConfirmTitle', { title }),
      body: t('hub.deleteConfirmBody'),
      confirmLabel: t('hub.delete'),
      danger: true,
    });
    if (!ok) return;
    await deleteChatSession(id, {
      isActive: id === activeChatId,
      deleteSession: (sid) => window.api.chatSessions.delete(sid),
      resetChat,
      removeSession,
    });
  }, [activeChatId, resetChat, removeSession, sessions]);

  const handleSetArchived = useCallback(async (id: string, archived: boolean) => {
    if (!window.api?.chatSessions) return;
    await window.api.chatSessions.setArchived(id, archived);
    // Main broadcasts the updated session via onChanged; update locally too
    // so the row moves between sections without waiting a round-trip.
    const sess = sessions.find((s) => s.id === id);
    if (sess) updateSession({ ...sess, archived });
  }, [sessions, updateSession]);

  const handleRenameCommit = useCallback(async (id: string, title: string) => {
    setRenamingId(null);
    if (!window.api?.chatSessions) return;
    await window.api.chatSessions.rename(id, title);
    const sess = sessions.find((s) => s.id === id);
    if (sess) updateSession({ ...sess, title });
  }, [sessions, updateSession]);

  const buildItems = useCallback(
    (sess: ChatSession): Array<ChatRowMenuItem | 'separator'> => {
      const isPinned = pinned.has(sess.id);
      return [
        isPinned
          ? { icon: PinOff, label: tt('hub.unpinChat'), onClick: () => togglePin(sess.id) }
          : { icon: Pin, label: tt('hub.pinChat'), onClick: () => togglePin(sess.id) },
        { icon: Pencil, label: tt('hub.renameChat'), onClick: () => setRenamingId(sess.id) },
        sess.archived
          ? { icon: ArchiveRestore, label: tt('hub.unarchiveChat'), onClick: () => void handleSetArchived(sess.id, false) }
          : { icon: Archive, label: tt('hub.archiveChat'), onClick: () => void handleSetArchived(sess.id, true) },
        { icon: Copy, label: tt('hub.copySessionId'), onClick: () => void navigator.clipboard.writeText(sess.id) },
        {
          icon: CornerUpLeft,
          label: tt('hub.continueBg'),
          onClick: () =>
            window.dispatchEvent(
              new CustomEvent('vlm:fill-chat-input', { detail: { text: '/continue-bg ' } })
            ),
        },
        'separator',
        { icon: Trash2, label: tt('hub.deleteChat'), onClick: () => void handleDelete(sess.id), danger: true },
      ];
    },
    [handleSetArchived, handleDelete, pinned, togglePin, tt]
  );

  if (orderedSessions.length === 0 && !emptyLabel && !footer) return null;

  const menuSession = menu ? orderedSessions.find((s) => s.id === menu.id) : null;

  return (
    <>
      <ul className="vlm-hub-chat-list" role="list">
        {orderedSessions.length === 0 && emptyLabel && (
          <li className="vlm-hub-chat-empty">{emptyLabel}</li>
        )}
        {orderedSessions.map((sess) => (
          <li key={sess.id}>
            {renamingId === sess.id ? (
              <div className="vlm-hub-chat-row is-renaming">
                <MessageSquare className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
                <div className="min-w-0 flex-1">
                  <RenameInput
                    initialValue={sess.title || tt('hub.untitledChat')}
                    onCommit={(title) => void handleRenameCommit(sess.id, title)}
                    onCancel={() => setRenamingId(null)}
                  />
                </div>
              </div>
            ) : (
              <div className="group relative">
                <button
                  type="button"
                  className={`vlm-hub-chat-row ${activeChatId === sess.id ? 'is-active' : ''}${pinned.has(sess.id) ? ' is-pinned' : ''}`}
                  onClick={() => onSelect(sess.id)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setMenu({ id: sess.id, x: e.clientX, y: e.clientY });
                  }}
                  title={
                    runningIds.has(sess.id) && liveTails[sess.id]
                      ? `${sess.title || tt('hub.untitledChat')}\n—\n…${liveTails[sess.id]}`
                      : sess.title || tt('hub.untitledChat')
                  }
                >
                  {runningIds.has(sess.id) ? (
                    <span
                      aria-hidden
                      className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full"
                      style={{ background: 'var(--warning)' }}
                    />
                  ) : pinned.has(sess.id) ? (
                    <Pin className="h-3 w-3 shrink-0 text-[var(--text-secondary)]" />
                  ) : (
                    <MessageSquare className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
                  )}
                  <span className="vlm-hub-chat-title">{sess.title || tt('hub.untitledChat')}</span>
                  <span className="vlm-hub-chat-time transition-opacity group-hover:opacity-0">
                    {timeAgo(sess.updated)}
                  </span>
                </button>
                {/* Hover-revealed pin toggle — saves the right-click round-trip
                    for the most common chat-list action. Pinned rows always
                    show the icon (faintly) so the affordance is discoverable
                    even on touch surfaces. */}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    togglePin(sess.id);
                  }}
                  className={`absolute right-1 top-1/2 grid h-5 w-5 -translate-y-1/2 place-items-center rounded transition-opacity hover:bg-[var(--bg-overlay)] hover:text-[var(--text-primary)] ${
                    pinned.has(sess.id)
                      ? 'opacity-70 text-[var(--text-tertiary)] group-hover:opacity-100'
                      : 'opacity-0 text-[var(--text-muted)] group-hover:opacity-100 focus:opacity-100'
                  }`}
                  aria-label={pinned.has(sess.id) ? tt('hub.unpinChat') : tt('hub.pinChat')}
                  title={pinned.has(sess.id) ? tt('hub.unpinChat') : tt('hub.pinChat')}
                  tabIndex={-1}
                >
                  {pinned.has(sess.id) ? (
                    <PinOff className="h-3 w-3" strokeWidth={2} />
                  ) : (
                    <Pin className="h-3 w-3" strokeWidth={2} />
                  )}
                </button>
                {/* Running chats grow a "tell" affordance — pre-fills /tell so
                    the user can steer the background turn without switching. */}
                {runningIds.has(sess.id) && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      window.dispatchEvent(
                        new CustomEvent('vlm:fill-chat-input', {
                          detail: { text: `/tell ${sess.id.slice(0, 8)} ` },
                        })
                      );
                    }}
                    className="absolute right-7 top-1/2 grid h-5 w-5 -translate-y-1/2 place-items-center rounded opacity-0 text-[var(--text-muted)] transition-opacity hover:bg-[var(--bg-overlay)] hover:text-[var(--text-primary)] group-hover:opacity-100 focus:opacity-100"
                    aria-label={tt('hub.tellChat')}
                    title={tt('hub.tellChat')}
                    tabIndex={-1}
                  >
                    <MessageSquarePlus className="h-3 w-3" strokeWidth={2} />
                  </button>
                )}
                {/* …and a stop affordance — abort the background turn in
                    place. The active chat's stop lives in the composer. */}
                {runningIds.has(sess.id) && sess.id !== activeChatId && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void window.api.chatSessions.abortSession(sess.id);
                    }}
                    className="absolute right-12 top-1/2 grid h-5 w-5 -translate-y-1/2 place-items-center rounded opacity-0 text-[var(--text-muted)] transition-opacity hover:bg-[var(--bg-overlay)] hover:text-[var(--warning)] group-hover:opacity-100 focus:opacity-100"
                    aria-label={tt('hub.stopChat')}
                    title={tt('hub.stopChat')}
                    tabIndex={-1}
                  >
                    <Square className="h-3 w-3" strokeWidth={2} />
                  </button>
                )}
              </div>
            )}
          </li>
        ))}
        {footer}
      </ul>

      {menu && menuSession && (
        <ChatRowMenu
          x={menu.x}
          y={menu.y}
          items={buildItems(menuSession)}
          onClose={() => setMenu(null)}
        />
      )}
    </>
  );
}
