/**
 * HubSidebar — single flat 256px column (Codex/ChatGPT desktop register).
 *
 * Top-to-bottom:
 *   1. Action rows  — New chat, Search  (flat, icon + label)
 *   2. Projects     — expandable folders → chat session rows
 *   3. Chats        — sessions not assigned to any project
 *   4. Archived     — archived sessions (self-hides when empty)
 *   5. Account row  — brand + the account's plan + Settings gear
 *
 * The old VS Code-style activity rail + side panel (Explorer/PR/Tasks/Pulse)
 * is gone; those surfaces live in the command palette and settings now.
 */

import { useEffect, useCallback, useMemo, useState, lazy, Suspense } from 'react';
import { Plus, Search, Settings as SettingsIcon, ChevronRight } from 'lucide-react';
import type { NotificationTarget } from '@shared/types';
import { useProjects } from '@/stores/projects';
import { standaloneSessions } from '@/lib/session-visibility';
import { useChatSessions } from '@/stores/chat-sessions';
import { useChat } from '@/stores/chat';
import { useBackground } from '@/stores/background';
import { useLicenseStore } from '@/stores/license';
import { useAccount } from '@/stores/account';
import { host } from '@/lib/host';
import { BrandMark } from '@/components/BrandMark';
import { ProjectsSection, openSession } from './ProjectsSection';
import { TasksSection } from './TasksSection';
import { AttentionSection } from './AttentionSection';
import { ChatRowList } from './ChatRowList';
import { useT } from '@/i18n';
import { addProjectFromFolder } from '@/lib/add-project';
import { tierLabel } from '@/lib/tier-label';

// Renders nothing until a runner is configured, which most sessions never
// do: its chunk loads after first paint (the main bundle sits at its budget).
// Nothing to show outside a git repository; its chunk loads after first paint.
const SentinelSection = lazy(() => import('./SentinelSection').then((m) => ({ default: m.SentinelSection })));
const RemoteTasksSection = lazy(() =>
  import('./RemoteTasksSection').then((m) => ({ default: m.RemoteTasksSection }))
);

/** A clicked notification names a task; the section that owns its overlays
 *  opens it — the diff of a finished one, the log of a failed one. */
export function openNotificationTarget(target: NotificationTarget): void {
  if (target.kind === 'sentinel') {
    window.dispatchEvent(new CustomEvent('vlm:show-sentinel'));
    return;
  }
  if (target.kind === 'remote-sentinel') {
    window.dispatchEvent(new CustomEvent('vlm:show-runner-sentinel', { detail: { runner: target.runner } }));
    return;
  }
  if (target.kind === 'remote-task') {
    window.dispatchEvent(new CustomEvent('vellum:open-remote-task', { detail: { runner: target.runner, taskId: target.taskId } }));
    return;
  }
  window.dispatchEvent(new CustomEvent('vellum:open-tasks-panel'));
  window.dispatchEvent(new CustomEvent(target.failed ? 'vellum:open-task-log' : 'vellum:open-task-diff', { detail: { taskId: target.taskId } }));
}

// ── Standalone chats section ──────────────────────────────────────────────────

/** Same door as the rail's New Agent, at the head of the list it fills — the
 *  shell owns the act (it has to unbind the workspace and reset the chat), so
 *  the button is handed it rather than inventing a second one. */
function ChatsSection({ onNewChat }: { onNewChat: () => void }) {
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
      <div className="vlm-hub-section-header">
        <button
          type="button"
          className="vlm-hub-section-toggle vlm-hub-section-toggle--inline"
          onClick={() => setCollapsed((c) => !c)}
          aria-expanded={!collapsed}
        >
          <span className="vlm-hub-section-label">{tt('hub.chats')}</span>
          <ChevronRight
            className={`vlm-hub-section-caret ${collapsed ? '' : 'rotate-90'}`}
            strokeWidth={2}
          />
        </button>
        <div className="vlm-hub-section-actions">
          <button
            type="button"
            className="vlm-hub-section-action"
            title={tt('hub.newChat')}
            aria-label={tt('hub.newChat')}
            onClick={onNewChat}
          >
            <Plus className="h-[14px] w-[14px]" strokeWidth={1.9} />
          </button>
        </div>
      </div>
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

  // Closed until asked. Archived chats are the sidebar's attic: the count says
  // there is something there, and that is all a thread list needs to say
  // about things the user has already put away.
  const [collapsed, setCollapsed] = useState(true);

  if (sessions.length === 0) return null;

  return (
    <section className="vlm-hub-section vlm-hub-chats-section">
      <button
        type="button"
        className="vlm-hub-section-header vlm-hub-section-toggle"
        onClick={() => setCollapsed((v) => !v)}
        aria-expanded={!collapsed}
      >
        <span className="vlm-hub-section-label">{tt('hub.archived')}</span>
        <ChevronRight
          className={`vlm-hub-section-caret ${collapsed ? '' : 'rotate-90'}`}
          strokeWidth={2}
        />
      </button>
      {!collapsed && (
        <ChatRowList sessions={sessions} activeChatId={activeChatId} onSelect={handleOpen} />
      )}
    </section>
  );
}

// ── Main export ───────────────────────────────────────────────────────────────

export function HubSidebar() {
  const tt = useT();
  useEffect(() => window.api.background.onOpenFromNotification(openNotificationTarget), []);
  const profile = useAccount((a) => a.profile);
  const resetChat = useChat((s) => s.resetChat);
  const licenseTier = useLicenseStore((s) => s.status.tier);
  const setActiveChatId = useChatSessions((s) => s.setActiveChatId);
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
  // it, attach the workspace, kick off a DNA scan. The welcome picker's last
  // row is the same act, so both call the same function.
  const handleAddProject = useCallback(async () => {
    await addProjectFromFolder();
  }, []);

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
            <Plus className="h-[14px] w-[14px] shrink-0" strokeWidth={1.8} />
            <span className="vlm-hub-side-action-label">{tt('hub.newChat')}</span>
            <kbd className="vlm-hub-side-kbd">^N</kbd>
          </button>
          <button type="button" className="vlm-hub-side-action" onClick={openConversationSearch}>
            <Search className="h-[14px] w-[14px] shrink-0" strokeWidth={1.8} />
            <span className="vlm-hub-side-action-label">{tt('hub.search')}</span>
            <kbd className="vlm-hub-side-kbd">^⇧F</kbd>
          </button>
        </div>
      </div>

      <div className="vlm-hub-sidebar-scroll">
        <AttentionSection />
        <Suspense fallback={null}>
          <SentinelSection />
        </Suspense>
        <ProjectsSection onNewProject={() => void handleAddProject()} />
        <TasksSection />
        <Suspense fallback={null}>
          <RemoteTasksSection />
        </Suspense>
        <ChatsSection onNewChat={handleNewChat} />
        <ArchivedSection />
      </div>

      <div className="vlm-hub-sidebar-bottom">
        <div className="vlm-hub-account-row">
          {/* Whoever is signed in, when anyone is. The product's own name and
              mark were the one thing this row could not tell you — you are
              looking at the product. The account's facts are who you are and
              what you are on (user call 2026-09-14); the plan keeps the second
              line, and which folder is open is still answered by Repositories,
              the crumbs and the context bar. Signed out, the mark and the
              product name stand as before. */}
          {profile?.avatar ? (
            <img className="vlm-hub-account-avatar" src={profile.avatar} alt="" aria-hidden />
          ) : profile ? (
            <span className="vlm-hub-account-avatar is-letter" aria-hidden>
              {(profile.name || profile.email).trim().charAt(0).toUpperCase()}
            </span>
          ) : (
            <BrandMark size={26} tone="quiet" />
          )}
          <span className="vlm-hub-account-meta">
            <span className="vlm-hub-account-name" title={profile?.email}>
              {profile ? profile.email : 'Vellum Code'}
            </span>
            <span className="vlm-hub-account-sub">{tierLabel(licenseTier)}</span>
          </span>
        </div>
        {/* Settings is a place you go, not a glyph tucked beside your name
            (user call 2026-09-14). It takes the rail's own width under the
            account row — the same target size as New Agent at the top, so the
            column opens and closes on two ends of one axis. */}
        <button
          type="button"
          className="vlm-hub-settings-btn"
          onClick={openSettings}
          title={tt('hub.settingsTitle')}
        >
          <SettingsIcon className="h-[15px] w-[15px] shrink-0" strokeWidth={1.75} />
          <span className="vlm-hub-settings-btn-label">{tt('common.settings')}</span>
        </button>
      </div>
    </aside>
  );
}
