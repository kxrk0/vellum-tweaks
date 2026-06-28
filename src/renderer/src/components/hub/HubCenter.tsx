/**
 * HubCenter — main surface for Hub mode.
 *
 * Two states:
 *   - Welcome: large headline + chat input + connector cards (no active messages)
 *   - In conversation: ChatTimeline above the input, connector cards hidden
 *
 * The transition is purely data-driven: if the chat store has messages,
 * we're "in conversation". The existing ChatTimeline and ChatInput
 * components are reused unchanged — they work without the IDE sidebar.
 */

import { type CSSProperties, useCallback, useEffect, useMemo, useState } from 'react';
import { FolderOpen, Search, GitCompareArrows, GitPullRequest, MessageSquare, Pin, SquareTerminal, X } from 'lucide-react';
import { useChat } from '@/stores/chat';
import { useProjects } from '@/stores/projects';
import { useChatSessions } from '@/stores/chat-sessions';
import { usePinnedChats } from '@/stores/pinned-chats';
import { useLayout } from '@/stores/layout';
import { ChatTimeline } from '../ChatTimeline';
import { ChatInput } from '../ChatInput';
import { ResizeHandle } from '../ResizeHandle';
import { TerminalPane } from '../terminal/TerminalPane';
import { FileTreePane } from '../editor/FileTreePane';
import { EditorPane } from '../editor/EditorPane';
import { useEditor } from '@/stores/editor';
import { ProjectIntroCard } from './ProjectIntroCard';
import { openSession } from './ProjectsSection';

// ── Quick-action card definitions ─────────────────────────────────────────────

interface QuickAction {
  id: string;
  icon: React.ElementType;
  label: string;
  subtitle: string;
  onClick: () => void;
}

function dispatchFillInput(text: string): void {
  window.dispatchEvent(new CustomEvent('vlm:fill-chat-input', { detail: { text } }));
}

const QUICK_ACTIONS: QuickAction[] = [
  {
    id: 'browse-files',
    icon: FolderOpen,
    label: 'Browse files',
    subtitle: 'Pick a file to discuss',
    onClick: () => window.dispatchEvent(new CustomEvent('vellum:open-file-picker')),
  },
  {
    id: 'search-code',
    icon: Search,
    label: 'Search code',
    subtitle: 'Ask about your codebase',
    onClick: () => dispatchFillInput('@codebase '),
  },
  {
    id: 'recent-diff',
    icon: GitCompareArrows,
    label: 'Recent diff',
    subtitle: 'Talk about uncommitted changes',
    onClick: () => dispatchFillInput('@diff '),
  },
  {
    id: 'pull-requests',
    icon: GitPullRequest,
    label: 'Pull Requests',
    subtitle: 'Open PR pane',
    onClick: () => window.dispatchEvent(new CustomEvent('vellum:open-pr-panel')),
  },
];

// ── Inline styles (owned by this file — keeps globals.css untouched) ──────────

const S = {
  grid: {
    // vlm-hub-quick-actions
    display: 'grid',
    gridTemplateColumns: 'repeat(2, 1fr)',
    gap: '10px',
    width: '100%',
    maxWidth: '720px',
  } satisfies CSSProperties,

  card: {
    // vlm-hub-quick-action
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '6px',
    padding: '16px 12px',
    minHeight: '88px',
    width: '100%',
    background: 'rgba(255,255,255,0.022)',
    border: '1px solid rgba(255,255,255,0.055)',
    borderRadius: '14px',
    cursor: 'pointer',
    fontFamily: 'inherit',
    textAlign: 'center' as const,
    transition: 'background 160ms ease, border-color 160ms ease, transform 160ms cubic-bezier(0.22,1,0.36,1)',
  } satisfies CSSProperties,

  cardHover: {
    background: 'rgba(255,255,255,0.045)',
    borderColor: 'rgba(255,255,255,0.10)',
    transform: 'translateY(-1px)',
  } satisfies CSSProperties,

  iconWrap: {
    // vlm-hub-quick-action__icon
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    color: 'rgba(255,255,255,0.55)',
    width: '24px',
    height: '24px',
  } satisfies CSSProperties,

  label: {
    // vlm-hub-quick-action__label
    fontFamily: "'Geist Variable', ui-sans-serif, system-ui, sans-serif",
    fontSize: '12px',
    fontWeight: 500,
    color: 'rgba(255,255,255,0.90)',
    letterSpacing: '-0.01em',
  } satisfies CSSProperties,

  subtitle: {
    // vlm-hub-quick-action__subtitle
    fontFamily: "'Geist Mono Variable', ui-monospace, monospace",
    fontSize: '10px',
    fontWeight: 400,
    color: 'rgba(255,255,255,0.38)',
    letterSpacing: '0.01em',
  } satisfies CSSProperties,
} as const;

// ── WelcomeQuickActions component ─────────────────────────────────────────────

function WelcomeQuickActions() {
  return (
    // className retained for external targeting / e2e selectors; styling is inline
    <div className="vlm-hub-quick-actions" style={S.grid}>
      {QUICK_ACTIONS.map(({ id, icon: Icon, label, subtitle, onClick }) => (
        <QuickActionCard
          key={id}
          icon={Icon}
          label={label}
          subtitle={subtitle}
          onClick={onClick}
        />
      ))}
    </div>
  );
}

function QuickActionCard({
  icon: Icon,
  label,
  subtitle,
  onClick,
}: {
  icon: React.ElementType;
  label: string;
  subtitle: string;
  onClick: () => void;
}) {
  const [hovered, setHovered] = useState(false);

  const cardStyle: CSSProperties = hovered
    ? { ...S.card, ...S.cardHover }
    : S.card;

  return (
    <button
      type="button"
      className="vlm-hub-quick-action"
      style={cardStyle}
      onClick={onClick}
      aria-label={label}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <span className="vlm-hub-quick-action__icon" style={S.iconWrap}>
        <Icon size={24} strokeWidth={1.5} />
      </span>
      <span className="vlm-hub-quick-action__label" style={S.label}>{label}</span>
      <span className="vlm-hub-quick-action__subtitle" style={S.subtitle}>{subtitle}</span>
    </button>
  );
}

function projectDisplayName(name: string | null | undefined): string {
  if (!name) return 'your project';
  return name;
}

// ── Recent chats row — top 4 non-archived sessions, pinned first ──────────────

function timeAgo(ts: number): string {
  const diff = Date.now() - ts;
  const m = Math.floor(diff / 60_000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d}d ago`;
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function RecentChatsRow() {
  const allSessions = useChatSessions((s) => s.sessions);
  const setActive = useChatSessions((s) => s.setActiveChatId);
  const loadTurns = useChat((s) => s.loadTurns);
  const pinned = usePinnedChats((s) => s.pinned);

  const recent = useMemo(() => {
    const live = allSessions.filter((s) => !s.archived);
    const pin = live.filter((s) => pinned.has(s.id));
    const rest = live.filter((s) => !pinned.has(s.id));
    return [...pin, ...rest]
      .sort((a, b) => {
        const aPinned = pinned.has(a.id) ? 1 : 0;
        const bPinned = pinned.has(b.id) ? 1 : 0;
        if (aPinned !== bPinned) return bPinned - aPinned;
        return b.updated - a.updated;
      })
      .slice(0, 4);
  }, [allSessions, pinned]);

  const onOpen = useCallback(
    (id: string) => void openSession(id, loadTurns, setActive),
    [loadTurns, setActive]
  );

  if (recent.length === 0) return null;

  return (
    <div className="vlm-hub-recent-chats" style={{ width: '100%', maxWidth: '720px' }}>
      <div
        style={{
          fontFamily: "'Geist Mono Variable', ui-monospace, monospace",
          fontSize: '10px',
          fontWeight: 600,
          letterSpacing: '0.08em',
          textTransform: 'uppercase',
          color: 'rgba(255,255,255,0.38)',
          marginBottom: '6px'
        }}
      >
        Resume recent
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '8px' }}>
        {recent.map((sess) => (
          <RecentChatPill
            key={sess.id}
            title={sess.title || 'Untitled chat'}
            subtitle={timeAgo(sess.updated)}
            pinned={pinned.has(sess.id)}
            onClick={() => onOpen(sess.id)}
          />
        ))}
      </div>
    </div>
  );
}

function RecentChatPill({
  title,
  subtitle,
  pinned,
  onClick
}: {
  title: string;
  subtitle: string;
  pinned: boolean;
  onClick: () => void;
}) {
  const [hovered, setHovered] = useState(false);
  return (
    <button
      type="button"
      className="vlm-hub-recent-chat"
      onClick={onClick}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      title={title}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: '10px',
        padding: '10px 12px',
        background: hovered ? 'rgba(255,255,255,0.045)' : 'rgba(255,255,255,0.022)',
        border: `1px solid ${hovered ? 'rgba(255,255,255,0.10)' : 'rgba(255,255,255,0.055)'}`,
        borderRadius: '10px',
        cursor: 'pointer',
        textAlign: 'left',
        transition: 'background 160ms ease, border-color 160ms ease'
      }}
    >
      <span style={{ color: 'rgba(255,255,255,0.50)', display: 'flex', flexShrink: 0 }}>
        {pinned ? <Pin size={13} strokeWidth={1.8} /> : <MessageSquare size={13} strokeWidth={1.5} />}
      </span>
      <span style={{ display: 'flex', flexDirection: 'column', minWidth: 0, flex: 1 }}>
        <span
          style={{
            fontFamily: "'Geist Variable', ui-sans-serif, system-ui, sans-serif",
            fontSize: '12.5px',
            fontWeight: 500,
            color: 'rgba(255,255,255,0.90)',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis'
          }}
        >
          {title}
        </span>
        <span
          style={{
            fontFamily: "'Geist Mono Variable', ui-monospace, monospace",
            fontSize: '9.5px',
            color: 'rgba(255,255,255,0.36)',
            letterSpacing: '0.02em',
            marginTop: '2px'
          }}
        >
          {subtitle}
        </span>
      </span>
    </button>
  );
}

// ── Terminal dock — bottom-anchored, resizable, mounts the PTY pane ───────────

function TerminalDock() {
  const open = useLayout((s) => s.terminalOpen);
  const height = useLayout((s) => s.terminalHeight);
  const setHeight = useLayout((s) => s.setTerminalHeight);
  const toggle = useLayout((s) => s.toggleTerminal);

  if (!open) return null;

  return (
    <div className="vlm-hub-terminal-dock" style={{ height }}>
      <ResizeHandle
        orientation="horizontal"
        value={height}
        min={120}
        max={600}
        invert
        onChange={setHeight}
      />
      <div className="vlm-hub-terminal-dock__header">
        <span className="vlm-hub-terminal-dock__title">
          <SquareTerminal size={13} strokeWidth={1.75} />
          Terminal
        </span>
        <button
          type="button"
          className="vlm-hub-terminal-dock__close"
          onClick={() => toggle(false)}
          aria-label="Close terminal"
          title="Close terminal  ·  Ctrl+`"
        >
          <X size={13} strokeWidth={1.75} />
        </button>
      </div>
      <div className="vlm-hub-terminal-dock__body">
        <TerminalPane />
      </div>
    </div>
  );
}

// ── Editor workspace view — file tree + Monaco, toggled from the rail ─────────

function EditorWorkspaceView() {
  const width = useLayout((s) => s.fileTreeWidth);
  const setWidth = useLayout((s) => s.setFileTreeWidth);

  return (
    <div className="vlm-hub-editor-view">
      <div className="vlm-hub-editor-tree" style={{ width, minWidth: 180 }}>
        <FileTreePane />
      </div>
      <ResizeHandle
        orientation="vertical"
        value={width}
        min={180}
        max={480}
        onChange={setWidth}
      />
      <div className="vlm-hub-editor-pane">
        <EditorPane />
      </div>
    </div>
  );
}

export function HubCenter() {
  const turns = useChat((s) => s.turns);
  const hasMessages = turns.length > 0;
  const editorOpen = useLayout((s) => s.editorOpen);
  const chatWidth = useLayout((s) => s.chatWidth);
  const setChatWidth = useLayout((s) => s.setChatWidth);
  const activeChatId = useChatSessions((s) => s.activeChatId);

  // The live preview tab is chat-scoped — switching/creating a chat must drop
  // the previous chat's streamed diff instead of leaving it stranded.
  useEffect(() => {
    useEditor.getState().closeTab('diff:__live__');
  }, [activeChatId]);

  const projects = useProjects((s) => s.projects);
  const activeProjectId = useProjects((s) => s.activeProjectId);
  const activeProject = projects.find((p) => p.id === activeProjectId) ?? null;

  return (
    <main className="vlm-hub-center">
      <div className="vlm-hub-center-stack">
        {editorOpen ? (
          /* IDE split: editor + live preview center, chat docked right. */
          <div className="vlm-hub-split">
            <div className="vlm-hub-split-editor">
              <EditorWorkspaceView />
            </div>
            <ResizeHandle
              orientation="vertical"
              value={chatWidth}
              min={360}
              max={720}
              onChange={setChatWidth}
              invert
            />
            <aside className="vlm-hub-split-chat" style={{ width: chatWidth }}>
              <div className="vlm-hub-timeline-wrap">
                <ChatTimeline />
              </div>
              <div className="vlm-hub-input-wrap vlm-hub-input-wrap--conversation">
                <ChatInput />
              </div>
            </aside>
          </div>
        ) : hasMessages ? (
          /* In-conversation state */
          <>
            <div className="vlm-hub-timeline-wrap">
              <ChatTimeline />
            </div>
            <div className="vlm-hub-input-wrap vlm-hub-input-wrap--conversation">
              <ChatInput />
            </div>
          </>
        ) : (
          /* Welcome state */
          <div className="vlm-hub-welcome">
            <h1 className="vlm-hub-headline">
              What should we work on
              {activeProject ? (
                <>
                  {' in '}
                  <span className="vlm-hub-headline-project">
                    {projectDisplayName(activeProject.name)}
                  </span>
                  {'?'}
                </>
              ) : (
                '?'
              )}
            </h1>

            <div className="vlm-hub-input-wrap">
              <ChatInput />
            </div>

            <div className="vlm-rise vlm-rise-1 w-full"><ProjectIntroCard /></div>
            <div className="vlm-rise vlm-rise-2 w-full"><RecentChatsRow /></div>
            <div className="vlm-rise vlm-rise-3 w-full"><WelcomeQuickActions /></div>
          </div>
        )}
      </div>
      <TerminalDock />
    </main>
  );
}
