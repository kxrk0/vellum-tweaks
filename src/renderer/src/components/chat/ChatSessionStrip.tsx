import {
  useEffect,
  useRef,
  useState,
  useCallback,
  type KeyboardEvent
} from 'react';
import {
  Plus,
  ChevronDown,
  Search,
  X,
  Trash2,
  Edit3,
  FileText,
  Wand2
} from 'lucide-react';
import { useChatSessions } from '@/stores/chat-sessions';
import { useChat } from '@/stores/chat';
import { Popover } from '@/components/Popover';
import { openSession } from '@/components/hub/ProjectsSection';
import { deleteChatSession } from './session-actions';
import type { ChatSession } from '@shared/types';
import { t } from '@/i18n';

// ─── helpers ──────────────────────────────────────────────────────────────────

function relativeTime(epochMs: number): string {
  const diff = Date.now() - epochMs;
  const s = Math.floor(diff / 1000);
  if (s < 60) return t('time.justNow');
  const m = Math.floor(s / 60);
  if (m < 60) return t('time.minutesAgo', { count: m });
  const h = Math.floor(m / 60);
  if (h < 24) return t('time.hoursAgo', { count: h });
  const d = Math.floor(h / 24);
  return t('time.daysAgo', { count: d });
}

// ─── context menu ─────────────────────────────────────────────────────────────

interface ContextMenuState {
  sessionId: string;
  x: number;
  y: number;
}

function SessionContextMenu({
  state,
  onClose,
  onRename,
  onDelete,
  onExport,
  onGenerateTitle
}: {
  state: ContextMenuState;
  onClose(): void;
  onRename(id: string): void;
  onDelete(id: string): void;
  onExport(id: string): void;
  onGenerateTitle(id: string): void;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onDown(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    }
    function onKey(e: globalThis.KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    document.addEventListener('mousedown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [onClose]);

  return (
    <div
      ref={ref}
      className="vlm-session-context-menu"
      style={{ top: state.y, left: state.x }}
      role="menu"
    >
      {[
        { icon: Edit3, label: t('strip.rename'), action: () => onRename(state.sessionId) },
        { icon: Wand2, label: t('strip.generateTitle'), action: () => onGenerateTitle(state.sessionId) },
        { icon: FileText, label: t('strip.exportMd'), action: () => onExport(state.sessionId) },
        null, // separator
        { icon: Trash2, label: t('hub.delete'), action: () => onDelete(state.sessionId), danger: true }
      ].map((item, i) =>
        item === null ? (
          <div key={`sep-${i}`} className="vlm-session-context-sep" role="separator" />
        ) : (
          <button
            key={item.label}
            type="button"
            role="menuitem"
            className={`vlm-session-context-item${item.danger ? ' is-danger' : ''}`}
            onClick={() => { item.action(); onClose(); }}
          >
            <item.icon className="vlm-session-context-icon" />
            {item.label}
          </button>
        )
      )}
    </div>
  );
}

// ─── inline rename input ───────────────────────────────────────────────────────

export function RenameInput({
  initialValue,
  onCommit,
  onCancel
}: {
  initialValue: string;
  onCommit(title: string): void;
  onCancel(): void;
}) {
  const [value, setValue] = useState(initialValue);
  const ref = useRef<HTMLInputElement>(null);

  useEffect(() => { ref.current?.select(); }, []);

  function onKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter') onCommit(value.trim() || initialValue);
    if (e.key === 'Escape') onCancel();
  }

  return (
    <input
      ref={ref}
      className="vlm-session-rename-input"
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onKeyDown={onKey}
      onBlur={() => onCommit(value.trim() || initialValue)}
    />
  );
}

// ─── session row ──────────────────────────────────────────────────────────────

function SessionRow({
  session,
  isActive,
  isRenaming,
  onSwitch,
  onContextMenu,
  onDelete,
  onRenameCommit,
  onRenameCancel
}: {
  session: ChatSession;
  isActive: boolean;
  isRenaming: boolean;
  onSwitch(id: string): void;
  onContextMenu(id: string, x: number, y: number): void;
  onDelete(id: string): void;
  onRenameCommit(id: string, title: string): void;
  onRenameCancel(): void;
}) {
  return (
    <div
      className={`vlm-session-row${isActive ? ' is-active' : ''}`}
      onClick={() => onSwitch(session.id)}
      onContextMenu={(e) => {
        e.preventDefault();
        onContextMenu(session.id, e.clientX, e.clientY);
      }}
      role="option"
      aria-selected={isActive}
      tabIndex={0}
      onKeyDown={(e) => e.key === 'Enter' && onSwitch(session.id)}
    >
      <div className="vlm-session-row-body">
        {isRenaming ? (
          <RenameInput
            initialValue={session.title}
            onCommit={(title) => onRenameCommit(session.id, title)}
            onCancel={onRenameCancel}
          />
        ) : (
          <span className="vlm-session-row-title">{session.title}</span>
        )}
        <div className="vlm-session-row-meta">
          <span className="vlm-session-row-time">{relativeTime(session.updated)}</span>
          <span className="vlm-session-row-chip">{session.messageCount}</span>
        </div>
      </div>
      <button
        type="button"
        className="vlm-session-row-delete"
        onClick={(e) => { e.stopPropagation(); onDelete(session.id); }}
        tabIndex={-1}
        aria-label={t('strip.deleteSession')}
      >
        <X className="h-3 w-3" />
      </button>
    </div>
  );
}

// ─── dropdown ─────────────────────────────────────────────────────────────────

function SessionDropdown({
  open,
  onOpenChange,
  anchorEl
}: {
  open: boolean;
  onOpenChange(open: boolean): void;
  anchorEl: HTMLElement | null;
}) {
  const sessions = useChatSessions((s) => s.sessions);
  const activeChatId = useChatSessions((s) => s.activeChatId);
  const removeSession = useChatSessions((s) => s.removeSession);
  const updateSession = useChatSessions((s) => s.updateSession);
  const setActiveChatId = useChatSessions((s) => s.setActiveChatId);
  const addSession = useChatSessions((s) => s.addSession);
  const resetChat = useChat((s) => s.resetChat);
  const loadTurns = useChat((s) => s.loadTurns);

  const [query, setQuery] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [ctxMenu, setCtxMenu] = useState<ContextMenuState | null>(null);

  const filtered = query.trim()
    ? sessions.filter((s) =>
        s.title.toLowerCase().includes(query.toLowerCase())
      )
    : sessions;

  const handleSwitch = useCallback(
    async (id: string) => {
      if (!window.api?.chatSessions) return;
      // openSession() reloads turns + tool-call map from the picked
      // session's history so the chat surface reflects the new chat,
      // not the one we just left.
      await openSession(id, loadTurns, setActiveChatId);
      onOpenChange(false);
    },
    [onOpenChange, setActiveChatId, loadTurns]
  );

  const handleNew = useCallback(async () => {
    if (!window.api?.chatSessions) return;
    // Main derives the workspace id from the bound root (project or
    // project-less), so this works with no project bound too.
    const sess = await window.api.chatSessions.create();
    if (!sess) return;
    addSession(sess);
    // Brand-new session: empty turns + the openSession draft swap.
    await openSession(sess.id, loadTurns, setActiveChatId);
    onOpenChange(false);
  }, [addSession, setActiveChatId, loadTurns, onOpenChange]);

  const handleDelete = useCallback(
    async (id: string) => {
      if (!window.api?.chatSessions) return;
      await deleteChatSession(id, {
        isActive: id === activeChatId,
        deleteSession: (sid) => window.api.chatSessions.delete(sid),
        resetChat,
        removeSession,
      });
    },
    [activeChatId, resetChat, removeSession]
  );

  const handleRenameCommit = useCallback(
    async (id: string, title: string) => {
      setRenamingId(null);
      if (!window.api?.chatSessions) return;
      await window.api.chatSessions.rename(id, title);
      const sess = sessions.find((s) => s.id === id);
      if (sess) updateSession({ ...sess, title });
    },
    [sessions, updateSession]
  );

  const handleExport = useCallback(async (id: string) => {
    if (!window.api?.chatSessions) return;
    const md = await window.api.chatSessions.exportMarkdown(id);
    const blob = new Blob([md], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `chat-${id}.md`;
    a.click();
    URL.revokeObjectURL(url);
  }, []);

  const handleGenerateTitle = useCallback(
    async (id: string) => {
      if (!window.api?.chatSessions) return;
      const title = await window.api.chatSessions.generateTitle(id);
      if (!title) return;
      const sess = sessions.find((s) => s.id === id);
      if (sess) updateSession({ ...sess, title });
    },
    [sessions, updateSession]
  );

  return (
    <>
      <Popover
        open={open}
        onOpenChange={onOpenChange}
        anchorEl={anchorEl}
        side="bottom"
        align="start"
        width={296}
        maxHeight={400}
        className="vlm-session-dropdown"
      >
        {/* New chat row */}
        <button
          type="button"
          className="vlm-session-new-row"
          onClick={handleNew}
        >
          <Plus className="h-3.5 w-3.5" />
          {t('hub.newChat')}
        </button>

        {/* Search */}
        <div className="vlm-session-search-row">
          <Search className="vlm-session-search-icon" />
          <input
            className="vlm-session-search-input"
            placeholder={t('strip.searchSessions')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            autoFocus
          />
        </div>

        {/* Session list */}
        <div className="vlm-session-list" role="listbox">
          {filtered.length === 0 ? (
            <div className="vlm-session-empty">{t('strip.noSessions')}</div>
          ) : (
            filtered.map((sess) => (
              <SessionRow
                key={sess.id}
                session={sess}
                isActive={sess.id === activeChatId}
                isRenaming={renamingId === sess.id}
                onSwitch={handleSwitch}
                onContextMenu={(id, x, y) => setCtxMenu({ sessionId: id, x, y })}
                onDelete={handleDelete}
                onRenameCommit={handleRenameCommit}
                onRenameCancel={() => setRenamingId(null)}
              />
            ))
          )}
        </div>
      </Popover>

      {ctxMenu && (
        <SessionContextMenu
          state={ctxMenu}
          onClose={() => setCtxMenu(null)}
          onRename={(id) => { setRenamingId(id); setCtxMenu(null); }}
          onDelete={handleDelete}
          onExport={handleExport}
          onGenerateTitle={handleGenerateTitle}
        />
      )}
    </>
  );
}

// ─── strip (public export) ────────────────────────────────────────────────────

export function ChatSessionStrip() {
  const sessions = useChatSessions((s) => s.sessions);
  const activeChatId = useChatSessions((s) => s.activeChatId);
  const addSession = useChatSessions((s) => s.addSession);
  const setActiveChatId = useChatSessions((s) => s.setActiveChatId);
  const bootstrap = useChatSessions((s) => s.bootstrap);
  const workspaceRoot = useChat((s) => s.workspaceRoot);
  const loadTurns = useChat((s) => s.loadTurns);

  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  const chevronRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  // Bootstrap on mount / workspace change.
  useEffect(() => {
    const unsub = bootstrap(workspaceRoot);
    return unsub;
  }, [workspaceRoot, bootstrap]);

  // Focus search input when opened.
  useEffect(() => {
    if (searchOpen) searchRef.current?.focus();
    else setSearchQuery('');
  }, [searchOpen]);

  const activeSession = sessions.find((s) => s.id === activeChatId);

  const handleNew = useCallback(async () => {
    if (!window.api?.chatSessions) return;
    // Main derives the workspace id from the bound root (project or
    // project-less), so this works with no project bound too.
    const sess = await window.api.chatSessions.create();
    if (!sess) return;
    addSession(sess);
    // Use openSession so the chat surface clears down to the new
    // session's (empty) turns + handles the per-session draft swap.
    await openSession(sess.id, loadTurns, setActiveChatId);
  }, [addSession, setActiveChatId, loadTurns]);

  return (
    <div className="vlm-session-strip">
      {/* New session button */}
      <button
        type="button"
        className="vlm-session-strip-new"
        onClick={handleNew}
        title={t('strip.newSession')}
        aria-label={t('strip.newSession')}
      >
        <Plus className="h-3.5 w-3.5" />
      </button>

      <div className="vlm-session-strip-divider" aria-hidden />

      {/* Active session name + chevron */}
      <button
        ref={chevronRef}
        type="button"
        className="vlm-session-strip-label"
        onClick={() => setDropdownOpen((o) => !o)}
        title={t('strip.switchSession')}
        aria-label={t('strip.switchSession')}
        aria-expanded={dropdownOpen}
      >
        <span className="vlm-session-strip-name">
          {activeSession?.title ?? t('hub.chats')}
        </span>
        <ChevronDown
          className={`vlm-session-strip-chevron${dropdownOpen ? ' is-open' : ''}`}
        />
      </button>

      <div className="flex-1" />

      {/* Inline search */}
      {searchOpen && (
        <input
          ref={searchRef}
          className="vlm-session-strip-search"
          placeholder={t('strip.searchShort')}
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          onKeyDown={(e) => e.key === 'Escape' && setSearchOpen(false)}
        />
      )}

      <button
        type="button"
        className={`vlm-session-strip-action${searchOpen ? ' is-active' : ''}`}
        onClick={() => setSearchOpen((o) => !o)}
        title={t('strip.searchInChat')}
        aria-label={t('strip.searchInChat')}
      >
        <Search className="h-3.5 w-3.5" />
      </button>

      <SessionDropdown
        open={dropdownOpen}
        onOpenChange={setDropdownOpen}
        anchorEl={chevronRef.current}
      />
    </div>
  );
}
