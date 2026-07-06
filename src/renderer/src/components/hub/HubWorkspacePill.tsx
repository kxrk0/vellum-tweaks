/**
 * HubWorkspacePill — the "bound folder" row under the composer (Codex/ChatGPT
 * desktop register). Clicking opens a project-switcher popover: search, the
 * project list (checkmark on the active one), "New project" (folder picker),
 * and "Don't work in a project" (project-less chat — detaches the agent from
 * any repo). Selecting a project rebinds the agent to its root.
 */

import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { FolderOpen, Folder, Search, Plus, X, Check, ChevronDown } from 'lucide-react';
import { useChat } from '@/stores/chat';
import { useProjects } from '@/stores/projects';
import { useChatSessions } from '@/stores/chat-sessions';
import { host } from '@/lib/host';
import { useT } from '@/i18n';

function pathTail(p: string | null | undefined): string {
  if (!p) return '';
  const parts = p.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? p;
}

const PANEL_WIDTH = 280;
const PANEL_MAX_HEIGHT = 380;
const TRIGGER_GAP = 8;
const VIEWPORT_PADDING = 8;

function HubWorkspacePillInner() {
  const tt = useT();
  const workspaceRoot = useChat((s) => s.workspaceRoot);
  const setWorkspaceRoot = useChat((s) => s.setWorkspaceRoot);
  const resetChat = useChat((s) => s.resetChat);
  const projects = useProjects((s) => s.projects);
  const activeProjectId = useProjects((s) => s.activeProjectId);
  const setActiveProjectId = useProjects((s) => s.setActiveProjectId);
  const setActiveChatId = useChatSessions((s) => s.setActiveChatId);

  // Changing the bound workspace mid-conversation would otherwise keep the
  // current chat open with a DIFFERENT repo now bound — new messages would
  // append to a chat scoped to the old root. Start a fresh chat instead so the
  // conversation is cleanly scoped to the new workspace. The old chat stays in
  // the sidebar. Only call this when the root actually changed.
  const freshChat = useCallback(() => {
    resetChat();
    setActiveChatId(null);
    host.send({ type: 'reset-chat' });
  }, [resetChat, setActiveChatId]);

  const activeProject = projects.find((p) => p.id === activeProjectId) ?? null;
  const projectLess = !workspaceRoot && !activeProject;
  const label = activeProject?.name ?? pathTail(workspaceRoot);

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number; maxHeight: number } | null>(null);

  // Bloom upward from the trigger — same placement idiom as PermissionModePill.
  useLayoutEffect(() => {
    if (!open) {
      setPos(null);
      return;
    }
    function place(): void {
      const t = triggerRef.current?.getBoundingClientRect();
      if (!t) return;
      const panelH = panelRef.current?.offsetHeight ?? PANEL_MAX_HEIGHT;
      const availableAbove = t.top - TRIGGER_GAP - VIEWPORT_PADDING;
      const finalH = Math.max(180, Math.min(PANEL_MAX_HEIGHT, availableAbove));
      const top = Math.max(VIEWPORT_PADDING, t.top - TRIGGER_GAP - Math.min(panelH, finalH));
      const left = Math.max(VIEWPORT_PADDING, t.left);
      setPos({ top, left, maxHeight: finalH });
    }
    place();
    const onResize = (): void => place();
    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onResize, true);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onResize, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    searchRef.current?.focus();
    function onDown(e: MouseEvent): void {
      const tgt = e.target as Node;
      if (triggerRef.current?.contains(tgt)) return;
      if (panelRef.current?.contains(tgt)) return;
      setOpen(false);
    }
    function onKey(e: KeyboardEvent): void {
      if (e.key === 'Escape') setOpen(false);
    }
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.toLowerCase().trim();
    return q ? projects.filter((p) => p.name.toLowerCase().includes(q)) : projects;
  }, [projects, query]);

  const selectProject = useCallback(
    async (id: string) => {
      setOpen(false);
      const p = projects.find((x) => x.id === id);
      if (!p) return;
      setActiveProjectId(id);
      if (p.workspaceRoot && p.workspaceRoot !== workspaceRoot) {
        const root = await window.api?.workspace?.openAtPath(p.workspaceRoot);
        if (root) {
          setWorkspaceRoot(root);
          freshChat();
        }
      }
    },
    [projects, workspaceRoot, setActiveProjectId, setWorkspaceRoot, freshChat],
  );

  const newProject = useCallback(async () => {
    setOpen(false);
    const chosen = await window.api?.workspace?.openFolder();
    if (!chosen) return;
    // openFolder already set + hot-reloaded the main root. The App workspace
    // effect calls ensureProjectForRoot → registers + activates.
    setWorkspaceRoot(chosen);
    if (chosen !== workspaceRoot) freshChat();
  }, [setWorkspaceRoot, workspaceRoot, freshChat]);

  const dontWork = useCallback(async () => {
    setOpen(false);
    const wasBound = workspaceRoot !== null;
    await window.api?.workspace?.closeRoot();
    setWorkspaceRoot(null);
    setActiveProjectId(null);
    if (wasBound) freshChat();
  }, [workspaceRoot, setWorkspaceRoot, setActiveProjectId, freshChat]);

  // Once a repo is bound the pill disappears — it only exists to get a fresh
  // session attached to a project. Switching later happens from the sidebar.
  // (After all hooks — rules-of-hooks.)
  if (!projectLess) return null;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="vlm-hub-project-pill"
        data-tour="project"
        title={workspaceRoot || tt('hub.chooseProject')}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        {projectLess ? (
          <Folder className="h-[14px] w-[14px] shrink-0 opacity-60" strokeWidth={1.75} />
        ) : (
          <FolderOpen className="h-[14px] w-[14px] shrink-0" strokeWidth={1.75} />
        )}
        <span className="vlm-hub-project-pill__label">
          {projectLess ? tt('hub.noProject') : label || tt('hub.chooseProjectShort')}
        </span>
        <ChevronDown className="h-3 w-3 shrink-0 opacity-50" strokeWidth={2} />
      </button>

      {open &&
        createPortal(
          <div
            ref={panelRef}
            className={['vlm-popover-card vlm-project-switcher', !pos && 'invisible'].join(' ')}
            style={{
              position: 'fixed',
              top: pos?.top ?? 0,
              left: pos?.left ?? 0,
              width: PANEL_WIDTH,
              maxHeight: pos?.maxHeight ?? PANEL_MAX_HEIGHT,
              zIndex: 1000,
            }}
            role="menu"
          >
            <div className="vlm-project-switcher__search">
              <Search className="h-3.5 w-3.5 shrink-0 text-text-muted" strokeWidth={1.85} />
              <input
                ref={searchRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={tt('hub.searchProjects')}
                className="vlm-project-switcher__input"
              />
            </div>

            <div className="vlm-project-switcher__list">
              {filtered.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="vlm-popover-item"
                  onClick={() => void selectProject(p.id)}
                  role="menuitem"
                >
                  <Folder className="mt-[1px] h-3.5 w-3.5 shrink-0 text-text-tertiary" strokeWidth={1.85} />
                  <span className="vlm-popover-item-label min-w-0 flex-1 truncate">{p.name}</span>
                  {p.id === activeProjectId && (
                    <Check className="h-3.5 w-3.5 shrink-0 text-text-primary" strokeWidth={2.5} />
                  )}
                </button>
              ))}
              {filtered.length === 0 && (
                <div className="vlm-project-switcher__empty">
                  {projects.length === 0 ? tt('hub.noProjectsYet') : tt('hub.noProjectsMatch')}
                </div>
              )}
            </div>

            <div className="vlm-project-switcher__divider" />
            <div className="vlm-project-switcher__footer">
              <button type="button" className="vlm-popover-item" onClick={() => void newProject()} role="menuitem">
                <Plus className="h-3.5 w-3.5 shrink-0 text-text-tertiary" strokeWidth={2} />
                <span className="vlm-popover-item-label">{tt('hub.newProject')}</span>
              </button>
              <button type="button" className="vlm-popover-item" onClick={() => void dontWork()} role="menuitem">
                <X className="h-3.5 w-3.5 shrink-0 text-text-tertiary" strokeWidth={2} />
                <span className="vlm-popover-item-label">{tt('hub.noProjectMode')}</span>
                {projectLess && <Check className="h-3.5 w-3.5 shrink-0 text-text-primary" strokeWidth={2.5} />}
              </button>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}

export const HubWorkspacePill = memo(HubWorkspacePillInner);
