/**
 * HubTopBar — frameless 34px drag strip (mock v5, 2026-09-13).
 *
 * The editor-window order, restored by user call: the brand slab and its
 * menu bar on the left, then the chrome that MOVES you — the sidebar toggle
 * and the back/forward arrows over chat history — and the window's own
 * controls on the right. The crumbs "repository › chat" sit dead centre of
 * the bar rather than after the menu: centred, they stay put as the left and
 * right clusters change width, which is why every desktop app puts the title
 * there. The bar is 34px (was 38) — an editor's title bar, not a header.
 *
 * While a turn runs a 1px light travels under the bar and the chat crumb
 * carries a pulsing dot.
 */

import { useEffect, useLayoutEffect, useRef } from 'react';
import { ArrowLeft, ArrowRight, PanelRight, PanelLeft } from 'lucide-react';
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
 * Chat navigation history — back/forward over activeChatId transitions.
 * Module-scope stacks survive re-renders; a `navigating` flag keeps
 * programmatic jumps from polluting the past.
 */
const navPast: string[] = [];
const navFuture: string[] = [];
let navigating = false;

function ChatNav() {
  const tt = useT();
  const activeChatId = useChatSessions((s) => s.activeChatId);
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

  return (
    <>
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
    </>
  );
}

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
          <span className="vlm-topbar-chat-title">{title}</span>
        </span>
      )}
    </div>
  );
}

/** Air between the crumbs and the cluster on either side of them. */
const CRUMB_GUTTER_PX = 16;
/** Below this the crumbs would show a separator and a letter ("› M"); none reads better than that. */
const CRUMB_MIN_PX = 120;

/**
 * How wide the centred crumbs may be: twice the smaller of the two margins
 * the side clusters leave, measured. It was a constant (`100vw - 940px`)
 * written against the English menus, and the Turkish ones are a hundred
 * pixels longer — at the minimum window the repository name ran into
 * "Yardım" (bench shot 2026-09-30). Measured, a longer language or a
 * wider cluster only leaves the crumbs less room, down to none.
 */
function useCrumbRoom(): {
  header: React.RefObject<HTMLElement | null>;
  left: React.RefObject<HTMLDivElement | null>;
  right: React.RefObject<HTMLDivElement | null>;
} {
  const header = useRef<HTMLElement | null>(null);
  const left = useRef<HTMLDivElement | null>(null);
  const right = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const h = header.current;
    const l = left.current;
    const r = right.current;
    if (!h || !l || !r) return;
    const measure = (): void => {
      const box = h.getBoundingClientRect();
      const leftEdge = l.getBoundingClientRect().right - box.left;
      const rightEdge = box.right - r.getBoundingClientRect().left;
      const room = Math.max(0, box.width - 2 * (Math.max(leftEdge, rightEdge) + CRUMB_GUTTER_PX));
      h.style.setProperty('--crumb-room', `${room < CRUMB_MIN_PX ? 0 : Math.floor(room)}px`);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    for (const el of [h, l, r]) ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return { header, left, right };
}

export function HubTopBar() {
  const tt = useT();
  const room = useCrumbRoom();
  const busy = useChat((s) => s.busy);
  const railOpen = useLayout((s) => s.railOpen);
  const setRailOpen = useLayout((s) => s.setRailOpen);
  const sidebarOpen = useLayout((s) => s.sidebarOpen);
  const setSidebarOpen = useLayout((s) => s.setSidebarOpen);

  return (
    <header ref={room.header} className="vlm-hub-topbar app-region-drag" data-tour="commands">
      <div className="vlm-topbar-brand">
        <BrandMark size={17} />
        <span className="vlm-topbar-wordmark"><b>Vellum</b> Code</span>
        <MenuBar />
      </div>

      {/* The chrome that moves you: the panel it lives beside, then history. */}
      <div ref={room.left} className="vlm-topbar-move app-region-no-drag">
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
        <span className="vlm-topbar-divider" aria-hidden />
        <ChatNav />
      </div>

      {/* Centred on the BAR, not on what is left over — so the title does not
          slide as the clusters beside it change width. Out of the flow, so it
          keeps the drag region whole behind it. */}
      <div className="vlm-topbar-center">
        <Crumbs />
      </div>

      {/* Drag region fills the gap */}
      <div className="flex-1" />

      <div ref={room.right} className="vlm-topbar-right app-region-no-drag">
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
