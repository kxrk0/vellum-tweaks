/**
 * HubTopBar — frameless 36px drag strip.
 *
 * Left: faint brand wordmark for identity, then one overflow menu (the
 * File / Edit / … / Help bar went 2026-09-02 — IDE chrome in a chat window).
 * Right: platform window controls. The bar is the window drag region except
 * the menu trigger and controls (marked app-region-no-drag so they stay
 * clickable).
 */

import { useEffect, useRef } from 'react';
import { ArrowLeft, ArrowRight, MessageSquare, PanelRight, PanelLeft } from 'lucide-react';
import { WindowControls } from '../WindowControls';
import { BrandMark } from '../BrandMark';
import { MenuBar } from './MenuBar';
import { useChatSessions } from '@/stores/chat-sessions';
import { useChat } from '@/stores/chat';
import { useLayout } from '@/stores/layout';
import { useProjects } from '@/stores/projects';
import { openSession } from './ProjectsSection';
import { useT } from '@/i18n';
import { cn } from '@/lib/cn';

/**
 * Chat navigation history — back/forward over activeChatId transitions
 * (the Agents Window arrows). Module-scope stacks survive re-renders; a
 * `navigating` flag keeps programmatic jumps from polluting the past.
 */
const navPast: string[] = [];
const navFuture: string[] = [];
let navigating = false;

function ChatNav() {
  const tt = useT();
  const activeChatId = useChatSessions((s) => s.activeChatId);
  const sessions = useChatSessions((s) => s.sessions);
  const setActiveChatId = useChatSessions((s) => s.setActiveChatId);
  const loadTurns = useChat((s) => s.loadTurns);
  const prevRef = useRef<string | null>(activeChatId);

  useEffect(() => {
    const prev = prevRef.current;
    prevRef.current = activeChatId;
    if (navigating) { navigating = false; return; }
    if (prev && prev !== activeChatId) {
      navPast.push(prev);
      navFuture.length = 0;
    }
  }, [activeChatId]);

  const go = (dir: 'back' | 'fwd'): void => {
    const from = dir === 'back' ? navPast : navFuture;
    const to = dir === 'back' ? navFuture : navPast;
    const target = from.pop();
    if (!target) return;
    if (activeChatId) to.push(activeChatId);
    navigating = true;
    void openSession(target, loadTurns, setActiveChatId);
  };

  const title = activeChatId
    ? sessions.find((s) => s.id === activeChatId)?.title || tt('hub.untitledChat')
    : null;
  // Where you are: the repository, then the chat. The bar used to show the
  // chat alone, so two chats in two repositories read the same.
  const workspaceRoot = useChat((s) => s.workspaceRoot);
  const projects = useProjects((s) => s.projects);
  const repo = workspaceRoot
    ? projects.find((p) => p.workspaceRoot === workspaceRoot)?.name ?? workspaceRoot.split(/[\\/]/).filter(Boolean).pop() ?? null
    : null;
  const busy = useChat((s) => s.busy);

  return (
    <div className="app-region-no-drag flex items-center gap-1 pl-1">
      <button
        type="button"
        className="vlm-topbar-nav"
        disabled={navPast.length === 0}
        onClick={() => go('back')}
        aria-label={tt('topbar.back')}
        title={tt('topbar.back')}
      >
        <ArrowLeft size={13} strokeWidth={1.75} />
      </button>
      <button
        type="button"
        className="vlm-topbar-nav"
        disabled={navFuture.length === 0}
        onClick={() => go('fwd')}
        aria-label={tt('topbar.forward')}
        title={tt('topbar.forward')}
      >
        <ArrowRight size={13} strokeWidth={1.75} />
      </button>
      {repo && <span className="vlm-topbar-crumb" title={workspaceRoot ?? undefined}>{repo}</span>}
      {repo && title && <span className="vlm-topbar-crumb-sep" aria-hidden>›</span>}
      {title && (
        <span className={cn('vlm-topbar-chat-tab', busy && 'is-live')} title={title}>
          {busy ? <span className="vlm-topbar-live-dot" aria-hidden /> : <MessageSquare size={11} strokeWidth={1.75} aria-hidden />}
          {title}
        </span>
      )}
    </div>
  );
}

export function HubTopBar() {
  const tt = useT();
  const busy = useChat((s) => s.busy);
  const railOpen = useLayout((s) => s.railOpen);
  const setRailOpen = useLayout((s) => s.setRailOpen);
  const sidebarOpen = useLayout((s) => s.sidebarOpen);
  const setSidebarOpen = useLayout((s) => s.setSidebarOpen);

  return (
    <header className="vlm-hub-topbar app-region-drag" data-tour="commands">
      <button
        type="button"
        className="vlm-topbar-nav app-region-no-drag ml-1.5"
        onClick={() => setSidebarOpen(!sidebarOpen)}
        aria-label={tt('topbar.toggleSidebar')}
        title={tt('topbar.toggleSidebar')}
        data-sidebar-toggle=""
        aria-pressed={sidebarOpen}
      >
        <PanelLeft size={13} strokeWidth={1.75} />
      </button>
      <div className="flex select-none items-center gap-2 pl-2.5">
        <BrandMark size={17} />
        <span className="flex items-baseline gap-1 leading-none">
          <span className="text-[12px] font-semibold tracking-[0.01em] text-[var(--text-secondary)]">
            Vellum
          </span>
          <span className="text-[12px] font-medium tracking-[0.01em] text-[var(--text-muted)]">
            Code
          </span>
        </span>
      </div>

      <MenuBar />

      <ChatNav />

      {/* Drag region fills the gap */}
      <div className="flex-1" />

      <button
        type="button"
        className="vlm-topbar-nav app-region-no-drag mr-1"
        onClick={() => setRailOpen(!railOpen)}
        aria-label={tt('topbar.toggleRail')}
        title={tt('topbar.toggleRail')}
        data-rail-toggle=""
        aria-pressed={railOpen}
      >
        <PanelRight size={13} strokeWidth={1.75} />
      </button>

      <div className="app-region-no-drag">
        <WindowControls />
      </div>
      {/* A run is a light travelling under the bar — the one moving thing in
          the chrome, gone the moment the turn ends. */}
      {busy && <span className="vlm-topbar-light" aria-hidden />}
    </header>
  );
}
