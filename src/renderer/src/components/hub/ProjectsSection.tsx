/**
 * ProjectsSection — expandable project list with nested recent chat sessions.
 *
 * Each project shows its 5 most recent chats (sorted by updated desc).
 * "Show more" expands to show all. Clicking a project name sets it as the
 * active project and shows the welcome screen. Clicking a chat switches
 * to that session.
 */

import { useState, useCallback, useMemo } from 'react';
import { Folder, FolderOpen, FolderPlus, Github, ListFilter, Plus, Pencil, Copy, Pin, PinOff, Trash2 } from 'lucide-react';
import { useProjects } from '@/stores/projects';
import { useChatSessions } from '@/stores/chat-sessions';
import { useChat, type Turn, type ToolCallView } from '@/stores/chat';
import { usePinnedProjects } from '@/stores/pinned-projects';
import { historyToTurns } from '@/lib/history';
import { ChatRowList } from './ChatRowList';
import { useGit } from '@/stores/git';
import { ChatRowMenu, type ChatRowMenuItem } from './ChatRowMenu';
import { RenameInput } from '@/components/chat/ChatSessionStrip';
import type { Project } from '@shared/types';
import { useT, t } from '@/i18n';
import { toast } from '@/lib/toast';
import { host } from '@/lib/host';
import { confirm } from '@/components/ConfirmDialog';

export async function openSession(
  chatId: string,
  loadTurns: (turns: Turn[], toolCalls: Record<string, ToolCallView>) => void,
  setActive: (id: string | null) => void
): Promise<void> {
  const api = window.api?.chatSessions;
  if (!api) return;
  // Light-up the sidebar row immediately.
  setActive(chatId);
  /**
   * Hold the centre column until all three steps below are done.
   *
   * The transcript used to paint after step two and the rest of the
   * session arrived behind it, so a card appeared under a conversation
   * the reader was already looking at. There is no timer on this: it
   * ends when the work does, which is the whole reason it can be shown
   * at all.
   */
  useChat.getState().setSessionLoading(true);
  try {

  // Rebind the workspace to the session's project BEFORE switching. ChatSessions
  // .Switch rebuilds the agent eagerly against the CURRENT workspace root, so
  // opening a chat from the flat Chats list or a different project would leave
  // the agent editing the previously-bound tree. We can't reverse the stored
  // workspaceId hash to a path in main, but the renderer has the projects list.
  //   • known project   → bind to its root
  //   • project-less ('') → detach to no project
  //   • unknown project  → leave the workspace untouched (can't resolve a path;
  //                         detaching would lose context just as wrongly)
  try {
    const sess = useChatSessions.getState().sessions.find((s) => s.id === chatId);
    const wid = sess?.workspaceId ?? '';
    const currentRoot = useChat.getState().workspaceRoot;
    const setWorkspaceRoot = useChat.getState().setWorkspaceRoot;
    if (wid) {
      const project = useProjects.getState().projects.find((p) => p.workspaceId === wid);
      const target = project?.workspaceRoot ?? null;
      if (target && target !== currentRoot) {
        const root = await window.api?.workspace?.openAtPath(target);
        if (root) setWorkspaceRoot(root);
        // A repository whose folder was renamed or deleted between sessions
        // used to fail in silence: the chat opened, nothing was bound, and the
        // composer went on inviting the reader to "choose a project" they had
        // already chosen. Say which folder is missing instead.
        else toast.error(t('hub.folderGone', { name: project?.name ?? target }));
      }
    } else if (currentRoot !== null) {
      await window.api?.workspace?.closeRoot();
      setWorkspaceRoot(null);
    }
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error('[hub] workspace rebind failed for', chatId, err);
  }

  // Pull the transcript first — it's a single SQLite read, ~5ms — and
  // paint the conversation. Switch (which rebuilds the agent + resolves
  // a fast-model + restores provider/model/mode) can take 200ms+ when an
  // API key check has to round-trip DPAPI; we don't want the user staring
  // at an empty welcome screen during that. Fire it in parallel.
  try {
    const history = await api.getHistory(chatId);
    const { turns, toolCalls } = historyToTurns(history);
    loadTurns(turns, toolCalls);
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error('[hub] getHistory failed for', chatId, err);
  }
  // Switch AFTER the paint, and read what it says: a turn still in flight has
  // to reopen the transcript's last assistant turn, or the reader is left
  // looking at the finish card of something that has not finished.
  try {
      const live = await api.switch(chatId);
      if (live?.running) useChat.getState().resumeLiveTurn(live.partial ?? '');
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('[hub] chatSessions.switch failed for', chatId, err);
    }
  } finally {
    // Every path, including the ones that logged and carried on: a view
    // held open by a failure nobody sees is worse than the flicker.
    useChat.getState().setSessionLoading(false);
  }
}

const RECENT_LIMIT = 5;

interface Props {
  onNewProject: () => void;
}

function ProjectRow({ project, isActive, onSelect }: {
  project: Project;
  isActive: boolean;
  onSelect: (id: string) => void;
}) {
  const branch = useGit((st) => (isActive ? st.status?.branch ?? null : null));
  const [expanded, setExpanded] = useState(isActive);
  const [showAll, setShowAll] = useState(false);

  // Select the raw sessions array; derive the filtered view in component
  // body via useMemo. Inline filter+sort selectors return new arrays per
  // store update and produce an infinite useSyncExternalStore loop.
  const allSessions = useChatSessions((s) => s.sessions);
  const activeChatId = useChatSessions((s) => s.activeChatId);
  const setActiveChatId = useChatSessions((s) => s.setActiveChatId);
  const loadTurns = useChat((s) => s.loadTurns);
  const workspaceRoot = useChat((s) => s.workspaceRoot);
  const setWorkspaceRoot = useChat((s) => s.setWorkspaceRoot);
  const renameProject = useProjects((s) => s.renameProject);
  const deleteProject = useProjects((s) => s.deleteProject);

  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [renaming, setRenaming] = useState(false);

  const sessions = useMemo(
    () => {
      const wid = project.workspaceId;
      if (!wid) return [];
      return allSessions
        .filter((sess) => sess.workspaceId === wid && !sess.archived)
        .sort((a, b) => b.updated - a.updated);
    },
    [allSessions, project.workspaceId]
  );

  const visible = showAll ? sessions : sessions.slice(0, RECENT_LIMIT);
  const hasMore = sessions.length > RECENT_LIMIT && !showAll;

  // Rebind the agent's workspace to this project before entering it. Selecting
  // a project/chat used to be cosmetic (only setActiveProjectId), so with more
  // than one project the agent kept reading/editing the PREVIOUS project's tree
  // and the bound-folder pill lied. openAtPath runs the full root hot-reload;
  // guarded so switching chats within the same project doesn't re-trigger it.
  // `report` is for the path where nothing else will say it — entering a
  // project that has no chats to open. A project row that opens a chat reports
  // from openSession instead, so the missing folder is named once, not twice.
  const bindProjectRoot = useCallback(async (report = false) => {
    const target = project.workspaceRoot;
    if (!target || target === workspaceRoot) return;
    const root = await window.api?.workspace?.openAtPath(target);
    if (root) { setWorkspaceRoot(root); return; }
    if (report) toast.error(t('hub.folderGone', { name: project.name }));
  }, [project.workspaceRoot, project.name, workspaceRoot, setWorkspaceRoot]);

  // Entering a project moves the CONVERSATION too. Binding the folder alone
  // left the previous project's transcript on screen while the agent worked
  // in the new tree — the next message then landed in a chat belonging to a
  // repo it was no longer about. Open this project's most recent chat, or
  // start clean when it has none.
  const handleSelectProject = useCallback(() => {
    // The row is its own fold: the active repository's row folds and unfolds
    // its chats, any other row opens that repository (mock v4 — no chevron).
    if (isActive) { setExpanded((v) => !v); return; }
    void (async () => {
      const latest = sessions[0];
      // Only the branch that will not reach openSession says the folder is
      // gone; otherwise the same missing folder gets named twice.
      await bindProjectRoot(!latest);
      onSelect(project.id);
      setExpanded(true);
      const current = useChatSessions.getState().activeChatId;
      if (current && sessions.some((s) => s.id === current)) return;
      if (latest) {
        await openSession(latest.id, loadTurns, setActiveChatId);
      } else {
        useChat.getState().resetChat();
        setActiveChatId(null);
        host.send({ type: 'reset-chat' });
      }
    })();
  }, [isActive, project.id, onSelect, bindProjectRoot, sessions, loadTurns, setActiveChatId]);

  // Start a chat already bound to THIS project. New Agent is deliberately a
  // clean slate now, so this row is where a project-scoped chat begins.
  const handleNewChatHere = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    void (async () => {
      await bindProjectRoot();
      onSelect(project.id);
      setExpanded(true);
      useChat.getState().resetChat();
      setActiveChatId(null);
      host.send({ type: 'reset-chat' });
    })();
  }, [bindProjectRoot, onSelect, project.id, setActiveChatId]);

  const handleSelectChat = useCallback((chatId: string) => {
    void (async () => {
      await bindProjectRoot();
      await openSession(chatId, loadTurns, setActiveChatId);
    })();
  }, [bindProjectRoot, loadTurns, setActiveChatId]);

  const wsRoot = project.workspaceRoot;
  const localPin = usePinnedProjects((s) => s.pinned.has(project.id));
  const togglePin = usePinnedProjects((s) => s.toggle);
  const isPinned = project.pinned || localPin;
  const tt = useT();
  // The chats go with the project and nothing brings them back, so the count
  // is named before the click, not reported after it.
  const chatCount = useMemo(
    () => (project.workspaceId ? allSessions.filter((s) => s.workspaceId === project.workspaceId).length : 0),
    [allSessions, project.workspaceId]
  );
  const confirmDeleteProject = useCallback(async () => {
    const ok = await confirm({
      title: t('hub.deleteProjectConfirmTitle', { name: project.name }),
      body: chatCount > 0
        ? t('hub.deleteProjectConfirmBodyChats', { count: chatCount })
        : t('hub.deleteProjectConfirmBody'),
      confirmLabel: t('hub.delete'),
      danger: true,
    });
    if (!ok) return;
    await deleteProject(project.id);
  }, [chatCount, deleteProject, project.id, project.name]);
  const menuItems: Array<ChatRowMenuItem | 'separator'> = [
    isPinned
      ? { icon: PinOff, label: tt('hub.unpinProject'), onClick: () => togglePin(project.id) }
      : { icon: Pin, label: tt('hub.pinProject'), onClick: () => togglePin(project.id) },
    { icon: Pencil, label: tt('hub.renameProject'), onClick: () => setRenaming(true) },
    ...(wsRoot
      ? [{ icon: Copy, label: tt('hub.copyFolderPath'), onClick: () => void navigator.clipboard.writeText(wsRoot) }]
      : []),
    'separator',
    { icon: Trash2, label: tt('hub.deleteProject'), onClick: () => void confirmDeleteProject(), danger: true }
  ];

  return (
    <li className="vlm-hub-project-item">
      <div
        className={`vlm-hub-project-row ${isActive ? 'is-active' : ''}`}
        role={renaming ? undefined : 'button'}
        tabIndex={renaming ? undefined : 0}
        onClick={renaming ? undefined : handleSelectProject}
        onKeyDown={renaming ? undefined : (e) => { if (e.key === 'Enter' || e.key === ' ') handleSelectProject(); }}
        onDoubleClick={renaming ? undefined : (e) => { e.stopPropagation(); setRenaming(true); }}
        onContextMenu={renaming ? undefined : (e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY }); }}
        aria-expanded={expanded}
      >
        {/* Open when its chats are showing — the mark says the state the row
            is in rather than repeating the word "folder" (reference crop
            2026-09-14). */}
        {isActive ? (
          <FolderOpen className="vlm-hub-project-icon" strokeWidth={1.8} aria-hidden />
        ) : (
          <Folder className="vlm-hub-project-icon" strokeWidth={1.8} aria-hidden />
        )}
        {renaming ? (
          <div className="min-w-0 flex-1">
            <RenameInput
              initialValue={project.name}
              onCommit={(name) => { setRenaming(false); void renameProject(project.id, name); }}
              onCancel={() => setRenaming(false)}
            />
          </div>
        ) : (
          <span className="vlm-hub-project-name">{project.name}</span>
        )}
        {!renaming && isActive && branch && (
          <span className="vlm-hub-project-branch">{branch}</span>
        )}
        {!renaming && isPinned && (
          <span className="vlm-hub-project-pin-dot" aria-label={tt('hub.pinned')} />
        )}
        {!renaming && (
          <button
            type="button"
            className="vlm-hub-project-newchat"
            onClick={handleNewChatHere}
            title={tt('hub.newChatHere', { name: project.name })}
            aria-label={tt('hub.newChatHere', { name: project.name })}
            tabIndex={-1}
          >
            <Plus className="h-3 w-3" strokeWidth={2} />
          </button>
        )}
      </div>

      {menu && (
        <ChatRowMenu
          x={menu.x}
          y={menu.y}
          items={menuItems}
          onClose={() => setMenu(null)}
        />
      )}

      {expanded && (
        <ChatRowList
          sessions={visible}
          activeChatId={activeChatId}
          onSelect={handleSelectChat}
          emptyLabel={tt('hub.noChatsYet')}
          footer={
            hasMore ? (
              <li>
                <button
                  type="button"
                  className="vlm-hub-show-more"
                  onClick={(e) => { e.stopPropagation(); setShowAll(true); }}
                >
                  {tt('hub.showMore', { count: sessions.length - RECENT_LIMIT })}
                </button>
              </li>
            ) : undefined
          }
        />
      )}
    </li>
  );
}

export function ProjectsSection({ onNewProject }: Props) {
  const tt = useT();
  const projects = useProjects((s) => s.projects);
  const activeProjectId = useProjects((s) => s.activeProjectId);
  const setActiveProjectId = useProjects((s) => s.setActiveProjectId);
  const loading = useProjects((s) => s.loading);
  const localPinned = usePinnedProjects((s) => s.pinned);
  const [collapsed, setCollapsed] = useState(false);

  // Pinned projects float to the top, preserving the main-process ordering
  // among the rest. project.pinned (currently no IPC to flip) unions with
  // the localStorage-only pin set so the user can mark favourites client-side.
  /**
   * Pinned first, always; pinned ONLY when the funnel is on.
   *
   * The rail's project list grows with every folder ever opened, and the
   * three you are actually working in are already marked. The filter is that
   * mark, used as a filter — no new state to keep, nothing to configure, and
   * it turns itself off when there is nothing pinned to show.
   */
  const [pinnedOnly, setPinnedOnly] = useState(false);
  const { ordered, pinnedCount } = useMemo(() => {
    if (projects.length === 0) return { ordered: projects, pinnedCount: 0 };
    const pinned: Project[] = [];
    const rest: Project[] = [];
    for (const p of projects) {
      if (p.pinned || localPinned.has(p.id)) pinned.push(p);
      else rest.push(p);
    }
    return {
      ordered: pinnedOnly && pinned.length > 0 ? pinned : [...pinned, ...rest],
      pinnedCount: pinned.length,
    };
  }, [projects, localPinned, pinnedOnly]);

  return (
    <section className="vlm-hub-section">
      <div className="vlm-hub-section-header">
        <button
          type="button"
          className="vlm-hub-section-toggle vlm-hub-section-toggle--inline"
          onClick={() => setCollapsed((c) => !c)}
          aria-expanded={!collapsed}
        >
          <span className="vlm-hub-section-label">{tt('hub.projects')}</span>
        </button>
        <div className="vlm-hub-section-actions">
          <button
            type="button"
            className={`vlm-hub-section-action${pinnedOnly ? ' is-on' : ''}`}
            title={pinnedOnly ? tt('hub.showAllProjects') : tt('hub.showPinnedOnly')}
            aria-label={pinnedOnly ? tt('hub.showAllProjects') : tt('hub.showPinnedOnly')}
            aria-pressed={pinnedOnly}
            disabled={pinnedCount === 0}
            onClick={() => setPinnedOnly((v) => !v)}
          >
            <ListFilter className="h-[13px] w-[13px]" strokeWidth={1.9} />
          </button>
          {/* Two ways a project starts: a folder you have, and a repository
              you do not have yet. The second used to mean leaving the app. */}
          <button
            type="button"
            className="vlm-hub-section-action"
            title={tt('git.clone.title')}
            aria-label={tt('git.clone.title')}
            onClick={() => window.dispatchEvent(new CustomEvent('vlm:clone-repo'))}
          >
            <Github className="h-[13px] w-[13px]" strokeWidth={1.9} />
          </button>
          <button
            type="button"
            className="vlm-hub-section-action"
            title={tt('hub.newProject')}
            aria-label={tt('hub.newProject')}
            onClick={onNewProject}
          >
            <FolderPlus className="h-[14px] w-[14px]" strokeWidth={1.9} />
          </button>
        </div>
      </div>
      {!collapsed && (
        loading && ordered.length === 0 ? (
          <div className="vlm-hub-project-skeleton" aria-hidden>
            <span /><span /><span />
          </div>
        ) : ordered.length === 0 ? (
          <p className="vlm-hub-empty-hint">
            {tt('hub.noProjectsYet')}{' '}
            <button type="button" className="vlm-hub-inline-btn" onClick={onNewProject}>
              {tt('hub.createOne')}
            </button>
          </p>
        ) : (
          <ul className="vlm-hub-project-list" role="list">
            {ordered.map((project) => (
              <ProjectRow
                key={project.id}
                project={project}
                isActive={project.id === activeProjectId}
                onSelect={setActiveProjectId}
              />
            ))}
          </ul>
        )
      )}
    </section>
  );
}
