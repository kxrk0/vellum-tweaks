/**
 * HubTopBar — frameless 38px drag strip (mock v4, 2026-09-05).
 *
 * Three columns: the brand slab and its overflow menu over the sidebar's
 * width, the crumbs "repository › chat" — a pulsing dot on the chat while a
 * turn runs — and the window's own controls with the two panel toggles.
 * While a turn runs a 1px light travels under the bar. The back/forward
 * arrows went with this pass: the crumbs say where you are, the sidebar is
 * how you move.
 */

import { PanelRight, PanelLeft } from 'lucide-react';
import { WindowControls } from '../WindowControls';
import { BrandMark } from '../BrandMark';
import { MenuBar } from './MenuBar';
import { useChatSessions } from '@/stores/chat-sessions';
import { useChat } from '@/stores/chat';
import { useLayout } from '@/stores/layout';
import { useProjects } from '@/stores/projects';
import { useT } from '@/i18n';
import { cn } from '@/lib/cn';

function Crumbs() {
  const tt = useT();
  const activeChatId = useChatSessions((s) => s.activeChatId);
  const sessions = useChatSessions((s) => s.sessions);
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

  if (!repo && !title) return null;
  return (
    <div className="vlm-topbar-crumbs">
      {repo && <span className="vlm-topbar-crumb" title={workspaceRoot ?? undefined}>{repo}</span>}
      {repo && title && <span className="vlm-topbar-crumb-sep" aria-hidden>›</span>}
      {title && (
        <span className={cn('vlm-topbar-chat-tab', busy && 'is-live')} title={title}>
          {busy && <span className="vlm-topbar-live-dot" aria-hidden />}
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
      <div className={cn('vlm-topbar-brand', !sidebarOpen && 'is-narrow')}>
        <BrandMark size={18} />
        <span className="vlm-topbar-wordmark"><b>Vellum</b> Code</span>
        <MenuBar />
      </div>

      <Crumbs />

      {/* Drag region fills the gap */}
      <div className="flex-1" />

      <div className="vlm-topbar-right app-region-no-drag">
        <button
          type="button"
          className="vlm-topbar-nav"
          onClick={() => setSidebarOpen(!sidebarOpen)}
          aria-label={tt('topbar.toggleSidebar')}
          title={tt('topbar.toggleSidebar')}
          data-sidebar-toggle=""
          aria-pressed={sidebarOpen}
        >
          <PanelLeft size={13} strokeWidth={1.75} />
        </button>
        <button
          type="button"
          className="vlm-topbar-nav"
          onClick={() => setRailOpen(!railOpen)}
          aria-label={tt('topbar.toggleRail')}
          title={tt('topbar.toggleRail')}
          data-rail-toggle=""
          aria-pressed={railOpen}
        >
          <PanelRight size={13} strokeWidth={1.75} />
        </button>
        <WindowControls />
      </div>
      {/* A run is a light travelling under the bar — the one moving thing in
          the chrome, gone the moment the turn ends. */}
      {busy && <span className="vlm-topbar-light" aria-hidden />}
    </header>
  );
}
