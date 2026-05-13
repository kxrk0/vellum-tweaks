import { useCallback, useState, type ReactNode } from 'react';
import { MessageSquare, Pencil, Archive, ArchiveRestore, Copy, Trash2 } from 'lucide-react';
import { useChatSessions } from '@/stores/chat-sessions';
import { useChat } from '@/stores/chat';
import type { ChatSession } from '@shared/types';
import { ChatRowMenu, type ChatRowMenuItem } from './ChatRowMenu';
import { RenameInput } from '@/components/chat/ChatSessionStrip';
import { deleteChatSession } from '@/components/chat/session-actions';

function timeAgo(ts: number): string {
  const diff = Date.now() - ts;
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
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
  const removeSession = useChatSessions((s) => s.removeSession);
  const updateSession = useChatSessions((s) => s.updateSession);
  const resetChat = useChat((s) => s.resetChat);

  const [menu, setMenu] = useState<MenuState | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);

  const handleDelete = useCallback(async (id: string) => {
    if (!window.api?.chatSessions) return;
    await deleteChatSession(id, {
      isActive: id === activeChatId,
      deleteSession: (sid) => window.api.chatSessions.delete(sid),
      resetChat,
      removeSession,
    });
  }, [activeChatId, resetChat, removeSession]);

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
    (sess: ChatSession): Array<ChatRowMenuItem | 'separator'> => [
      { icon: Pencil, label: 'Rename chat', onClick: () => setRenamingId(sess.id) },
      sess.archived
        ? { icon: ArchiveRestore, label: 'Unarchive chat', onClick: () => void handleSetArchived(sess.id, false) }
        : { icon: Archive, label: 'Archive chat', onClick: () => void handleSetArchived(sess.id, true) },
      { icon: Copy, label: 'Copy session ID', onClick: () => void navigator.clipboard.writeText(sess.id) },
      'separator',
      { icon: Trash2, label: 'Delete chat', onClick: () => void handleDelete(sess.id), danger: true },
    ],
    [handleSetArchived, handleDelete]
  );

  if (sessions.length === 0 && !emptyLabel && !footer) return null;

  const menuSession = menu ? sessions.find((s) => s.id === menu.id) : null;

  return (
    <>
      <ul className="vlm-hub-chat-list" role="list">
        {sessions.length === 0 && emptyLabel && (
          <li className="vlm-hub-chat-empty">{emptyLabel}</li>
        )}
        {sessions.map((sess) => (
          <li key={sess.id}>
            {renamingId === sess.id ? (
              <div className="vlm-hub-chat-row is-renaming">
                <MessageSquare className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
                <div className="min-w-0 flex-1">
                  <RenameInput
                    initialValue={sess.title || 'Untitled chat'}
                    onCommit={(title) => void handleRenameCommit(sess.id, title)}
                    onCancel={() => setRenamingId(null)}
                  />
                </div>
              </div>
            ) : (
              <button
                type="button"
                className={`vlm-hub-chat-row ${activeChatId === sess.id ? 'is-active' : ''}`}
                onClick={() => onSelect(sess.id)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setMenu({ id: sess.id, x: e.clientX, y: e.clientY });
                }}
                title={sess.title || 'Untitled chat'}
              >
                <MessageSquare className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
                <span className="vlm-hub-chat-title">{sess.title || 'Untitled chat'}</span>
                <span className="vlm-hub-chat-time">{timeAgo(sess.updated)}</span>
              </button>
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
