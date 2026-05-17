/**
 * HubSidebar — fixed 260px left column for Hub mode.
 *
 * Top-to-bottom layout:
 *   1. New chat button
 *   2. Icon actions: Search, Plugins, Automations
 *   3. Projects section (expandable folders → chat session rows)
 *   4. Chats section (sessions not assigned to any project)
 *   5. Settings at bottom
 */

import { useEffect, useCallback, useMemo, useState } from 'react';
import { Plus, Search, Puzzle, Zap, Settings as SettingsIcon, GitPullRequest, ListTodo, FolderOpen, Activity } from 'lucide-react';
import { useProjects } from '@/stores/projects';
import { useChatSessions } from '@/stores/chat-sessions';
import { useChat } from '@/stores/chat';
import { host } from '@/lib/host';
import { ProjectsSection, openSession } from './ProjectsSection';
import { ChatRowList } from './ChatRowList';
import { PrSidebar } from '@/components/pr/PRSidebar';
import { BackgroundTasksPane } from './BackgroundTasksPane';
import { PulsePane } from '@/components/pulse/PulsePane';

// ── Workspace breadcrumb ──────────────────────────────────────────────────────

/** Split on both `/` and `\` so Windows absolute paths work correctly. */
function splitPath(p: string): string[] {
  return p.split(/[\\/]/).filter(Boolean);
}

/**
 * Truncate a path string to at most `maxLen` characters.
 * Prefers end-truncation with an ellipsis so the deepest segment stays readable.
 * e.g. "C:/Users/oguz/Desktop/OptimizeToday" → "C:/Users/oguz/Desktop/Op…"
 */
function truncatePath(p: string, maxLen: number): string {
  if (p.length <= maxLen) return p;
  return p.slice(0, maxLen - 1) + '…';
}

function WorkspaceCrumb() {
  const workspaceRoot = useChat((s) => s.workspaceRoot);

  const parts = workspaceRoot ? splitPath(workspaceRoot) : [];
  const basename = parts.length > 0 ? (parts[parts.length - 1] ?? '') : '';
  // Parent is everything before the last segment, re-joined with the OS separator
  // that was actually used. We normalise to `/` for display.
  const parentRaw = parts.length > 1 ? parts.slice(0, -1).join('/') : null;
  const parent = parentRaw ? truncatePath(parentRaw, 36) : null;

  const handleClick = useCallback(async () => {
    const chosen = await window.api?.workspace?.openFolder();
    if (!chosen) return;
    useChat.getState().setWorkspaceRoot(chosen);
    await window.api?.workspace?.openAtPath(chosen);
  }, []);

  return (
    <button
      type="button"
      className="vlm-hub-workspace-crumb"
      onClick={() => void handleClick()}
      title={workspaceRoot ?? 'Pick a workspace folder'}
      aria-label="Switch workspace"
    >
      <FolderOpen className="vlm-hub-workspace-crumb__icon" />
      <span className="vlm-hub-workspace-crumb__text">
        <span className="vlm-hub-workspace-crumb__name">
          {basename || 'No workspace'}
        </span>
        {parent && (
          <span className="vlm-hub-workspace-crumb__path">{parent}</span>
        )}
      </span>
    </button>
  );
}

// ── Sidebar icon action button ────────────────────────────────────────────────

function SideAction({
  icon: Icon,
  label,
  onClick,
  active,
}: {
  icon: React.ElementType;
  label: string;
  onClick?: () => void;
  active?: boolean;
}) {
  return (
    <button
      type="button"
      className={`vlm-hub-side-action ${active ? 'is-active' : ''}`}
      title={label}
      aria-label={label}
      onClick={onClick}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" />
      <span className="vlm-hub-side-action-label">{label}</span>
    </button>
  );
}

// ── Standalone chats section ──────────────────────────────────────────────────

function ChatsSection() {
  // Select the raw sessions array — derived (filtered/sorted) selectors
  // allocate a new array on every store update, which Zustand sees as a
  // changed value and triggers a re-render that allocates again → infinite
  // useSyncExternalStore loop. Compute the derived view in component body.
  const allSessions = useChatSessions((s) => s.sessions);
  const loading = useChatSessions((s) => s.loading);
  const activeChatId = useChatSessions((s) => s.activeChatId);
  const setActiveChatId = useChatSessions((s) => s.setActiveChatId);
  const loadTurns = useChat((s) => s.loadTurns);

  const sessions = useMemo(
    () =>
      allSessions
        .filter((sess) => !sess.workspaceId && !sess.archived)
        .sort((a, b) => b.updated - a.updated)
        .slice(0, 8),
    [allSessions]
  );

  const handleOpen = useCallback(
    (chatId: string) => void openSession(chatId, loadTurns, setActiveChatId),
    [loadTurns, setActiveChatId]
  );

  // Loading + nothing-seen-yet → render 3 skeleton rows instead of self-
  // hiding. Once the first fetch resolves with zero standalone chats the
  // section collapses cleanly via the existing return-null below.
  if (loading && allSessions.length === 0) {
    return (
      <section className="vlm-hub-section vlm-hub-chats-section">
        <div className="vlm-hub-section-header">
          <span className="vlm-hub-section-label">Chats</span>
        </div>
        <ul className="vlm-hub-chat-list" role="list" aria-busy="true">
          {[0, 1, 2].map((i) => (
            <li key={i} className="px-2 py-1.5">
              <div className="h-2.5 w-3/4 animate-pulse rounded bg-white/6" />
              <div className="mt-1 h-2 w-1/3 animate-pulse rounded bg-white/4" />
            </li>
          ))}
        </ul>
      </section>
    );
  }

  if (sessions.length === 0) return null;

  return (
    <section className="vlm-hub-section vlm-hub-chats-section">
      <div className="vlm-hub-section-header">
        <span className="vlm-hub-section-label">Chats</span>
      </div>
      <ChatRowList sessions={sessions} activeChatId={activeChatId} onSelect={handleOpen} />
    </section>
  );
}

// ── Archived chats section ────────────────────────────────────────────────────

function ArchivedSection() {
  const allSessions = useChatSessions((s) => s.sessions);
  const activeChatId = useChatSessions((s) => s.activeChatId);
  const setActiveChatId = useChatSessions((s) => s.setActiveChatId);
  const loadTurns = useChat((s) => s.loadTurns);

  const sessions = useMemo(
    () =>
      allSessions
        .filter((sess) => sess.archived)
        .sort((a, b) => b.updated - a.updated),
    [allSessions]
  );

  const handleOpen = useCallback(
    (chatId: string) => void openSession(chatId, loadTurns, setActiveChatId),
    [loadTurns, setActiveChatId]
  );

  if (sessions.length === 0) return null;

  return (
    <section className="vlm-hub-section vlm-hub-chats-section">
      <div className="vlm-hub-section-header">
        <span className="vlm-hub-section-label">Archived</span>
      </div>
      <ChatRowList sessions={sessions} activeChatId={activeChatId} onSelect={handleOpen} />
    </section>
  );
}

// ── Main export ───────────────────────────────────────────────────────────────

export function HubSidebar() {
  const [prPanelOpen, setPrPanelOpen] = useState(false);
  const [tasksPanelOpen, setTasksPanelOpen] = useState(false);
  const [pulsePanelOpen, setPulsePanelOpen] = useState(false);

  const setPaletteOpen = useCallback(() => {
    // Dispatch the same event that App.tsx listens to for the palette.
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'P', ctrlKey: true, shiftKey: true, bubbles: true })
    );
  }, []);

  // Sidebar "Search" icon opens the cross-session conversation search overlay
  // (Ctrl+Shift+F) — FTS5-backed, ranked by bm25. The command palette is still
  // reachable via Ctrl+Shift+P.
  const openConversationSearch = useCallback(() => {
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'F', ctrlKey: true, shiftKey: true, bubbles: true })
    );
  }, []);

  const openSettings = useCallback(() => {
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: ',', ctrlKey: true, bubbles: true })
    );
  }, []);

  const openPlugins = useCallback(() => {
    // Navigate to plugins settings tab via the same openSettings helper.
    window.dispatchEvent(new CustomEvent('vlm:open-settings', { detail: { tab: 'plugins' } }));
  }, []);

  const openAutomations = useCallback(() => {
    window.dispatchEvent(new CustomEvent('vlm:open-settings', { detail: { tab: 'hooks' } }));
  }, []);

  const resetChat = useChat((s) => s.resetChat);
  const setActiveChatId = useChatSessions((s) => s.setActiveChatId);
  const createProject = useProjects((s) => s.createProject);
  const setWorkspaceRoot = useChat((s) => s.setWorkspaceRoot);

  // "+" on the Projects section → pick a folder, create a project named after
  // it, attach the workspace, kick off a DNA scan. No name prompt, no modal.
  const handleAddProject = useCallback(async () => {
    const wsApi = window.api?.workspace;
    if (!wsApi) return;
    const chosen = await wsApi.openFolder();
    if (!chosen) return; // user cancelled the OS folder picker
    const name = chosen.split(/[\\/]/).filter(Boolean).pop() ?? chosen;
    const project = await createProject(name, chosen);
    if (!project) return;
    await window.api?.workspace?.openAtPath(chosen);
    setWorkspaceRoot(chosen);
    void window.api?.dna?.run();
  }, [createProject, setWorkspaceRoot]);

  const handleNewChat = useCallback(() => {
    resetChat();
    // Drop the sidebar highlight too — we're in a brand-new chat with no
    // session yet (one gets created + broadcast on the first message).
    setActiveChatId(null);
    host.send({ type: 'reset-chat' });
  }, [resetChat, setActiveChatId]);

  // Open PR panel when the welcome screen's quick-action card fires this event.
  useEffect(() => {
    const handler = () => setPrPanelOpen(true);
    window.addEventListener('vellum:open-pr-panel', handler);
    return () => window.removeEventListener('vellum:open-pr-panel', handler);
  }, []);

  // Open Tasks panel via programmatic event (e.g. from a welcome card or agent action).
  useEffect(() => {
    const handler = () => setTasksPanelOpen(true);
    window.addEventListener('vellum:open-tasks-panel', handler);
    return () => window.removeEventListener('vellum:open-tasks-panel', handler);
  }, []);

  // Hub sidebar lists chats across every project, so bootstrap with null —
  // chat-sessions store treats null as "accept any workspaceId" both for
  // the initial list query and for incoming onChanged broadcasts.
  // Previously this passed `workspaceRoot` (the absolute path), which the
  // store happily compared against `session.workspaceId` (a sha1 hash) and
  // thus filtered out every legitimate session.
  const bootstrapSessions = useChatSessions((s) => s.bootstrap);
  useEffect(() => {
    const unsub = bootstrapSessions(null);
    return unsub;
  }, [bootstrapSessions]);

  return (
    <>
      <aside className="vlm-hub-sidebar">
        {/* Workspace + New chat */}
        <div className="vlm-hub-sidebar-top">
          <WorkspaceCrumb />
          <button
            type="button"
            className="vlm-hub-new-chat-btn"
            onClick={handleNewChat}
            aria-label="New chat"
          >
            <Plus className="h-4 w-4" />
            <span>New chat</span>
          </button>
        </div>

        {/* Quick actions */}
        <nav className="vlm-hub-sidebar-actions" aria-label="Hub actions">
          <SideAction icon={Search}          label="Search chats"   onClick={openConversationSearch} />
          <SideAction icon={Puzzle}          label="Plugins"        onClick={openPlugins} />
          <SideAction icon={Zap}             label="Automations"    onClick={openAutomations} />
          <SideAction
            icon={GitPullRequest}
            label="Pull Requests"
            onClick={() => setPrPanelOpen((o) => !o)}
            active={prPanelOpen}
          />
          <SideAction
            icon={ListTodo}
            label="Tasks"
            onClick={() => setTasksPanelOpen((o) => !o)}
            active={tasksPanelOpen}
          />
          <SideAction
            icon={Activity}
            label="Pulse"
            onClick={() => setPulsePanelOpen((o) => !o)}
            active={pulsePanelOpen}
          />
        </nav>

        {/* PR panel — inline, collapsible */}
        {prPanelOpen && (
          <div className="vlm-hub-pr-panel" aria-label="Pull Requests panel">
            <PrSidebar />
          </div>
        )}

        {/* Background Tasks panel — inline, collapsible */}
        {tasksPanelOpen && (
          <div className="vlm-hub-tasks-panel" aria-label="Background Tasks panel">
            <BackgroundTasksPane />
          </div>
        )}

        {/* Pulse dashboard — operational ops view (session/spend/git/lsp/audit/agents/activity). */}
        {pulsePanelOpen && (
          <div className="vlm-hub-tasks-panel" aria-label="Pulse dashboard">
            <PulsePane />
          </div>
        )}

        {/* Scrollable middle: projects + standalone chats */}
        <div className="vlm-hub-sidebar-scroll">
          <ProjectsSection onNewProject={() => void handleAddProject()} />
          <ChatsSection />
          <ArchivedSection />
        </div>

        {/* Settings at the very bottom */}
        <div className="vlm-hub-sidebar-bottom">
          <SideAction icon={SettingsIcon} label="Settings" onClick={openSettings} />
        </div>
      </aside>
    </>
  );
}
