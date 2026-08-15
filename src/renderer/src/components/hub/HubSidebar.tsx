/**
 * HubSidebar — single flat 256px column (Codex/ChatGPT desktop register).
 *
 * Top-to-bottom:
 *   1. Action rows  — New chat, Search  (flat, icon + label)
 *   2. Projects     — expandable folders → chat session rows
 *   3. Chats        — sessions not assigned to any project
 *   4. Archived     — archived sessions (self-hides when empty)
 *   5. Account row  — brand + bound-folder tail + Settings gear
 *
 * The old VS Code-style activity rail + side panel (Explorer/PR/Tasks/Pulse)
 * is gone; those surfaces live in the command palette and settings now.
 */

import { useEffect, useCallback, useMemo, useState } from 'react';
import { SquarePen, Search, Settings as SettingsIcon, ChevronDown, Workflow, SlidersHorizontal } from 'lucide-react';
import { useProjects } from '@/stores/projects';
import { standaloneSessions } from '@/lib/session-visibility';
import { useChatSessions } from '@/stores/chat-sessions';
import { useChat } from '@/stores/chat';
import { useBackground } from '@/stores/background';
import { useLicenseStore } from '@/stores/license';
import { host } from '@/lib/host';
import { BrandMark } from '@/components/BrandMark';
import { ProjectsSection, openSession } from './ProjectsSection';
import { TasksSection } from './TasksSection';
import { ChatRowList } from './ChatRowList';
import { UpdateButton } from '@/components/updater/UpdateButton';
import { useT } from '@/i18n';

function pathTail(p: string | null | undefined): string {
  if (!p) return '';
  const parts = p.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? p;
}

// ── Standalone chats section ──────────────────────────────────────────────────

function ChatsSection() {
  const tt = useT();
  // Select the raw sessions array — derived (filtered/sorted) selectors
  // allocate a new array on every store update, which Zustand sees as a
  // changed value and triggers an infinite useSyncExternalStore loop.
  const allSessions = useChatSessions((s) => s.sessions);
  const loading = useChatSessions((s) => s.loading);
  const activeChatId = useChatSessions((s) => s.activeChatId);
  const setActiveChatId = useChatSessions((s) => s.setActiveChatId);
  const loadTurns = useChat((s) => s.loadTurns);
  const [collapsed, setCollapsed] = useState(false);

  // Every chat no project section will render: the project-less ones, plus
  // any whose project row is gone (deleting a project used to make its whole
  // history invisible — the rows were filtered out here AND had no project to
  // nest under, while still sitting in the database).
  const projects = useProjects((s) => s.projects);
  const knownWorkspaceIds = useMemo(
    () => new Set(projects.map((p) => p.workspaceId).filter((w): w is string => !!w)),
    [projects]
  );
  const sessions = useMemo(
    () => standaloneSessions(allSessions, knownWorkspaceIds),
    [allSessions, knownWorkspaceIds]
  );

  const handleOpen = useCallback(
    (chatId: string) => void openSession(chatId, loadTurns, setActiveChatId),
    [loadTurns, setActiveChatId]
  );

  if (loading && allSessions.length === 0) {
    return (
      <section className="vlm-hub-section vlm-hub-chats-section">
        <div className="vlm-hub-section-header">
          <span className="vlm-hub-section-label">{tt('hub.chats')}</span>
        </div>
        <ul className="vlm-hub-chat-list" role="list" aria-busy="true">
          {[0, 1, 2].map((i) => (
            <li key={i} className="px-2 py-1.5">
              <div className="h-2.5 w-3/4 animate-pulse rounded bg-[var(--vlm-soft-bg-hover)]" style={{ animationDelay: `${i * 90}ms` }} />
              <div className="mt-1 h-2 w-1/3 animate-pulse rounded bg-[var(--vlm-soft-bg)]" style={{ animationDelay: `${i * 90}ms` }} />
            </li>
          ))}
        </ul>
      </section>
    );
  }

  if (sessions.length === 0) return null;

  return (
    <section className="vlm-hub-section vlm-hub-chats-section">
      <button
        type="button"
        className="vlm-hub-section-header vlm-hub-section-toggle"
        onClick={() => setCollapsed((c) => !c)}
        aria-expanded={!collapsed}
      >
        <ChevronDown
          className={`vlm-hub-section-caret h-3 w-3 ${collapsed ? '-rotate-90' : ''}`}
          strokeWidth={2}
        />
        <span className="vlm-hub-section-label">{tt('hub.chats')}</span>
        <span className="vlm-hub-section-count">{sessions.length}</span>
      </button>
      {!collapsed && (
        <ChatRowList sessions={sessions} activeChatId={activeChatId} onSelect={handleOpen} />
      )}
    </section>
  );
}

// ── Archived chats section ────────────────────────────────────────────────────

function ArchivedSection() {
  const tt = useT();
  const allSessions = useChatSessions((s) => s.sessions);
  const activeChatId = useChatSessions((s) => s.activeChatId);
  const setActiveChatId = useChatSessions((s) => s.setActiveChatId);
  const loadTurns = useChat((s) => s.loadTurns);

  // Task transcripts are created archived so they don't clutter chat lists —
  // that includes THIS one. They're reachable from their task row instead.
  const bgTasks = useBackground((s) => s.tasks);
  const sessions = useMemo(() => {
    const taskChatIds = new Set(bgTasks.map((t) => t.chatId).filter(Boolean));
    return allSessions
      .filter((sess) => sess.archived && !taskChatIds.has(sess.id))
      .sort((a, b) => b.updated - a.updated);
  }, [allSessions, bgTasks]);

  const handleOpen = useCallback(
    (chatId: string) => void openSession(chatId, loadTurns, setActiveChatId),
    [loadTurns, setActiveChatId]
  );

  if (sessions.length === 0) return null;

  return (
    <section className="vlm-hub-section vlm-hub-chats-section">
      <div className="vlm-hub-section-header">
        <span className="vlm-hub-section-label">{tt('hub.archived')}</span>
      </div>
      <ChatRowList sessions={sessions} activeChatId={activeChatId} onSelect={handleOpen} />
    </section>
  );
}

// ── Main export ───────────────────────────────────────────────────────────────

export function HubSidebar() {
  const tt = useT();
  const resetChat = useChat((s) => s.resetChat);
  const workspaceRoot = useChat((s) => s.workspaceRoot);
  const licenseTier = useLicenseStore((s) => s.status.tier);
  const setActiveChatId = useChatSessions((s) => s.setActiveChatId);
  const createProject = useProjects((s) => s.createProject);
  const setActiveProjectId = useProjects((s) => s.setActiveProjectId);
  const setWorkspaceRoot = useChat((s) => s.setWorkspaceRoot);

  const openConversationSearch = useCallback(() => {
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'F', ctrlKey: true, shiftKey: true, bubbles: true })
    );
  }, []);

  const openSettings = useCallback(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: ',', ctrlKey: true, bubbles: true }));
  }, []);

  // "+" on the Projects section → pick a folder, create a project named after
  // it, attach the workspace, kick off a DNA scan. No name prompt, no modal.
  const handleAddProject = useCallback(async () => {
    const wsApi = window.api?.workspace;
    if (!wsApi) return;
    const chosen = await wsApi.openFolder();
    if (!chosen) return;
    const name = chosen.split(/[\\/]/).filter(Boolean).pop() ?? chosen;
    const project = await createProject(name, chosen);
    if (!project) return;
    // openFolder already set + hot-reloaded the main root; just mirror it.
    setWorkspaceRoot(chosen);
    void window.api?.dna?.run();
  }, [createProject, setWorkspaceRoot]);

  // New Agent is a CLEAN slate: it used to keep whatever repo was bound, so a
  // fresh chat silently inherited the last project and there was no way to
  // start one without a project at all. Picking a repo now happens where the
  // work does — the context row above the composer, or a project row in this
  // sidebar (its + starts a chat already bound to it).
  const handleNewChat = useCallback(() => {
    void window.api?.workspace?.closeRoot?.().catch(() => {});
    setWorkspaceRoot(null);
    setActiveProjectId(null);
    resetChat();
    setActiveChatId(null);
    host.send({ type: 'reset-chat' });
  }, [resetChat, setActiveChatId, setWorkspaceRoot, setActiveProjectId]);

  // Hub lists chats across every project, so bootstrap with null — the
  // chat-sessions store treats null as "accept any workspaceId".
  const bootstrapSessions = useChatSessions((s) => s.bootstrap);
  useEffect(() => {
    const unsub = bootstrapSessions(null);
    return unsub;
  }, [bootstrapSessions]);

  return (
    <aside className="vlm-hub-sidebar" data-tour="sidebar">
      <div className="vlm-hub-sidebar-top">
        <div className="vlm-hub-sidebar-actions">
          <button type="button" className="vlm-hub-side-action" onClick={handleNewChat}>
            <SquarePen className="h-[14px] w-[14px] shrink-0" strokeWidth={1.75} />
            <span className="vlm-hub-side-action-label">{tt('hub.newChat')}</span>
          </button>
          <button type="button" className="vlm-hub-side-action" onClick={openConversationSearch}>
            <Search className="h-[14px] w-[14px] shrink-0" strokeWidth={1.75} />
            <span className="vlm-hub-side-action-label">{tt('hub.search')}</span>
          </button>
          <button
            type="button"
            className="vlm-hub-side-action"
            onClick={() => window.dispatchEvent(new CustomEvent('vellum:open-automations'))}
          >
            <Workflow className="h-[14px] w-[14px] shrink-0" strokeWidth={1.75} />
            <span className="vlm-hub-side-action-label">{tt('hub.automations')}</span>
          </button>
          <button type="button" className="vlm-hub-side-action" onClick={openSettings}>
            <SlidersHorizontal className="h-[14px] w-[14px] shrink-0" strokeWidth={1.75} />
            <span className="vlm-hub-side-action-label">{tt('hub.customize')}</span>
          </button>
        </div>
      </div>

      <div className="vlm-hub-sidebar-scroll">
        <ProjectsSection onNewProject={() => void handleAddProject()} />
        <TasksSection />
        <ChatsSection />
        <ArchivedSection />
      </div>

      <div className="vlm-hub-sidebar-bottom">
        <div className="vlm-hub-account-row">
          <BrandMark size={22} />
          <span className="vlm-hub-account-meta">
            <span className="vlm-hub-account-name">Vellum Code</span>
            <span className="vlm-hub-account-sub" title={workspaceRoot ?? undefined}>
              {licenseTier !== 'free' ? `${licenseTier} · ` : ''}
              {pathTail(workspaceRoot) || tt('hub.noFolder')}
            </span>
          </span>
          <UpdateButton />
          <button
            type="button"
            className="vlm-hub-account-gear"
            onClick={openSettings}
            aria-label={tt('common.settings')}
            title={tt('hub.settingsTitle')}
          >
            <SettingsIcon className="h-[14px] w-[14px]" strokeWidth={1.75} />
          </button>
        </div>
      </div>
    </aside>
  );
}
