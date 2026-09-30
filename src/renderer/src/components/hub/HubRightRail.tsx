import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Brain, GitBranch, Globe, SquareTerminal, FileCode2, FileText, ChevronsLeft, ChevronsRight } from 'lucide-react';
import { useLayout, type RailTab } from '@/stores/layout';
import { useEditorTabs } from '@/stores/editor-tabs';
import { useChat } from '@/stores/chat';
import { usePreview } from '@/stores/preview';
import { useProjects } from '@/stores/projects';
import { useGit } from '@/stores/git';
import { useTerminal } from '@/stores/terminal';
import { useGitConnection } from '@/stores/git-connection';
import type { TerminalSessionMeta } from '@shared/types';
import { ChangesPanel } from './ChangesPanel';
import { RailEditorPane } from './RailEditorPane';
import { PreviewPanel } from './PreviewPanel';
import { RailTerminalPane } from './RailTerminalPane';
import { ArtifactsPanel } from './ArtifactsPanel';
import { artifactsFrom } from '@/lib/artifacts';
import { getRailTerminalSessionId } from '@/lib/rail-terminal-session';
import { useT } from '@/i18n';
import { useWindowSize } from '@/hooks/useWindowSize';
import { RAIL_MIN, RAIL_MAX, effectiveRailWidth, maxRailWidth } from '@/lib/rail-width';

/**
 * HubRightRail — the Agents Window tool rail (Cursor register). Collapsed
 * it is a quiet vertical icon group at the window edge: hovering an icon
 * shows its label pill, the « button opens a compact overview menu (open
 * terminal tabs + the repo's tools with live diff stats). Expanded it hosts
 * one tool panel at a time behind a horizontal icon-tab bar where the active
 * tab carries its label. The chat column's centring is independent of the
 * rail — opening it never shifts message content.
 */

type TabDef = { id: RailTab; icon: typeof GitBranch; labelKey: 'rail.git' | 'rail.browser' | 'rail.terminal' | 'rail.editor' | 'rail.artifacts' | 'rail.brain' };

/**
 * The work surfaces an agent window needs: what changed, what it looks like,
 * what the shell says. The folder tree that used to sit here was an IDE
 * surface — browsing files is not what this window is for, and the agent
 * finds them itself.
 */
const TABS: ReadonlyArray<TabDef> = [
  { id: 'git', icon: GitBranch, labelKey: 'rail.git' },
  { id: 'preview', icon: Globe, labelKey: 'rail.browser' },
  { id: 'terminal', icon: SquareTerminal, labelKey: 'rail.terminal' },
];

/**
 * The file view exists only while a file is being looked at. It is reached by
 * peeking — a path in a tool card, a diagnostic, a search hit — and goes away
 * with the last closed file. A permanent Editor tab invited the window to be
 * an editor, which it is not.
 */
const EDITOR_TAB: TabDef = { id: 'editor', icon: FileCode2, labelKey: 'rail.editor' };

/**
 * What this conversation produced — present only while it has produced
 * something, for the same reason the file view is. An empty tab is a promise
 * the window does not keep.
 */
const ARTIFACTS_TAB: TabDef = { id: 'artifacts', icon: FileText, labelKey: 'rail.artifacts' };

/**
 * Marginalia — the notes this repository carries about itself — as a thing to
 * read, only inside a git repository, where it can be built. Its chunk loads
 * when the tab is opened (the main bundle sits at its budget).
 */
const BRAIN_TAB: TabDef = { id: 'brain', icon: Brain, labelKey: 'rail.brain' };
const MarginaliaPanel = lazy(() => import('./MarginaliaPanel').then((m) => ({ default: m.MarginaliaPanel })));

const RAIL_W_LS = 'vlm-rail-width';
// Auto-open target for Preview: comfortable page width without swallowing the
// whole window.
const PREVIEW_MIN_W = 480;

/** Open the bottom terminal dock — the rail never embeds a second xterm on
 *  the same PTY (double-attach splits the output stream). */
function openTerminalDock(): void {
  window.dispatchEvent(new KeyboardEvent('keydown', { key: '`', ctrlKey: true, bubbles: true }));
}

export function HubRightRail() {
  const dirty = useGit((st) => st.status?.files.length ?? 0);
  const tt = useT();
  const [width, setWidth] = useState<number>(() => {
    const n = Number(localStorage.getItem(RAIL_W_LS));
    return Number.isFinite(n) && n >= RAIL_MIN && n <= RAIL_MAX ? n : 340;
  });
  const widthRef = useRef(width);
  widthRef.current = width;

  // What the window can afford right now. The STORED width is left alone, so
  // maximizing gives the user back the rail they chose instead of making them
  // drag it out again.
  const { width: winW } = useWindowSize();
  const sidebarOpen = useLayout((s) => s.sidebarOpen);
  const shownWidth = effectiveRailWidth(width, winW, sidebarOpen);

  // Drag the left edge — the rail sits on the right, so dragging LEFT grows it.
  const startResize = useCallback((e: React.MouseEvent): void => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = widthRef.current;
    const max = maxRailWidth(window.innerWidth, useLayout.getState().sidebarOpen);
    const move = (ev: MouseEvent): void => {
      const next = Math.min(max, Math.max(Math.min(RAIL_MIN, max), startW + (startX - ev.clientX)));
      setWidth(next);
    };
    const up = (): void => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      try { localStorage.setItem(RAIL_W_LS, String(widthRef.current)); } catch { /* keep session width */ }
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  }, []);

  const open = useLayout((s) => s.railOpen);
  const tab = useLayout((s) => s.railTab);
  const setOpen = useLayout((s) => s.setRailOpen);
  const setTab = useLayout((s) => s.setRailTab);
  const previewUnseen = usePreview((s) => s.unseen);
  const markPreviewSeen = usePreview((s) => s.markSeen);
  const workspaceRoot = useChat((s) => s.workspaceRoot);
  const terminalDockOpen = useTerminal((s) => s.open);

  // Live terminal sessions (names + count) for the label pills and the
  // overview menu. Fetched, not polled — mount, dock open/close, menu open.
  const [sessions, setSessions] = useState<TerminalSessionMeta[]>([]);
  const refreshSessions = useCallback(async (): Promise<void> => {
    try {
      const list = await window.api.terminal.list();
      setSessions(list.filter((s) => !s.agent));
    } catch { /* terminal subsystem not ready — keep the generic label */ }
  }, []);
  useEffect(() => { void refreshSessions(); }, [refreshSessions, terminalDockOpen]);

  const terminalLabel = sessions[0]?.title ?? tt('rail.terminal');

  // Overview menu (« on the collapsed strip): open terminal tabs + the
  // repo's tools with live working-tree stats.
  const [menuOpen, setMenuOpen] = useState(false);
  const [diffStat, setDiffStat] = useState<{ added: number; removed: number } | null>(null);
  const stripRef = useRef<HTMLElement>(null);

  const openMenu = useCallback(async (): Promise<void> => {
    setMenuOpen((v) => !v);
    void refreshSessions();
    if (!workspaceRoot) { setDiffStat(null); return; }
    try {
      const diff = await window.api.git.getDiff();
      let added = 0;
      let removed = 0;
      for (const line of diff.split('\n')) {
        if (line.startsWith('+') && !line.startsWith('+++')) added++;
        else if (line.startsWith('-') && !line.startsWith('---')) removed++;
      }
      setDiffStat({ added, removed });
    } catch {
      setDiffStat(null);
    }
  }, [refreshSessions, workspaceRoot]);

  useEffect(() => {
    if (!menuOpen) return;
    const close = (e: MouseEvent): void => {
      if (!stripRef.current?.contains(e.target as Node)) setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  // Preview auto-open asks for a comfortable width via this event (fired by
  // PreviewWatcher). Grow, never shrink; persist so the choice sticks.
  useEffect(() => {
    const grow = (): void => {
      setWidth((w) => {
        const next = Math.min(RAIL_MAX, Math.max(w, PREVIEW_MIN_W));
        if (next !== w) { try { localStorage.setItem(RAIL_W_LS, String(next)); } catch { /* keep */ } }
        return next;
      });
    };
    window.addEventListener('vlm:preview-ensure-width', grow);
    return () => window.removeEventListener('vlm:preview-ensure-width', grow);
  }, []);

  // The dot means "a preview appeared while you were elsewhere" — clear it the
  // moment the tab is actually on screen.
  useEffect(() => {
    if (open && tab === 'preview' && previewUnseen) markPreviewSeen();
  }, [open, tab, previewUnseen, markPreviewSeen]);
  const projects = useProjects((s) => s.projects);
  const activeProjectId = useProjects((s) => s.activeProjectId);
  const repoName =
    projects.find((p) => p.id === activeProjectId)?.name ??
    (workspaceRoot ? workspaceRoot.replace(/\\/g, '/').split('/').filter(Boolean).pop() : null);

  const openTab = useCallback((id: RailTab): void => {
    setMenuOpen(false);
    setTab(id);
    setOpen(true);
  }, [setTab, setOpen]);

  // No workspace: the rail still renders (the user must always SEE the
  // Agents Window shell — an invisible rail reads as a missing feature).
  // Workspace-bound tabs show an empty state instead.
  const noWorkspace = !workspaceRoot;
  const editorOpen = useEditorTabs((st) => st.tabs.length > 0);
  // The artifacts tab appears the moment this conversation has produced
  // something and goes with it, the same way the file view does.
  const toolCalls = useChat((st) => st.toolCalls);
  const hasArtifacts = useMemo(() => artifactsFrom(toolCalls).length > 0, [toolCalls]);
  const isRepo = useGitConnection((st) => st.loaded && (st.connection?.isRepo ?? false));
  const visibleTabs = [
    ...TABS,
    ...(isRepo ? [BRAIN_TAB] : []),
    ...(hasArtifacts ? [ARTIFACTS_TAB] : []),
    ...(editorOpen ? [EDITOR_TAB] : []),
  ];

  if (!open) {
    return (
      <aside className="vlm-rail vlm-rail--collapsed" aria-label={tt('rail.aria')} ref={stripRef}>
        {/* The strip and the overview menu are the same surface in two forms —
            opening the menu morphs the icon column into the labeled list in
            place (Cursor register), so the icons hide rather than coexist. */}
        {!menuOpen && (
          <>
            {visibleTabs.map(({ id, icon: Icon, labelKey }) => (
              <button
                key={id}
                type="button"
                className="vlm-rail-icon"
                aria-label={tt(labelKey)}
                onClick={() => openTab(id)}
              >
                <Icon size={16} strokeWidth={1.75} />
                {id === 'preview' && previewUnseen && <span className="vlm-rail-tab-dot" />}
                {id === 'git' && dirty > 0 && <span className="vlm-rail-tab-badge">{dirty}</span>}
                <span className="vlm-rail-tip">{id === 'terminal' ? terminalLabel : tt(labelKey)}</span>
              </button>
            ))}
            <span className="vlm-rail-strip-rule" aria-hidden />
            <button
              type="button"
              className="vlm-rail-icon"
              aria-label={tt('rail.expand')}
              aria-expanded={menuOpen}
              onClick={() => void openMenu()}
            >
              <ChevronsLeft size={16} strokeWidth={1.75} />
              <span className="vlm-rail-tip">{tt('rail.expand')}</span>
            </button>
          </>
        )}

        {menuOpen && (
          <div className="vlm-rail-xmenu" role="menu">
            {sessions.length > 0 && (
              <>
                <div className="vlm-rail-xmenu-head">{tt('rail.openTabs')}</div>
                {sessions.map((s) => {
                  // The rail's own terminal lives in the rail tab; the dock
                  // filters that session out of its reattach sweep, so
                  // routing it to the dock would open an empty panel.
                  const isRail = s.id === getRailTerminalSessionId();
                  return (
                    <button
                      key={s.id}
                      type="button"
                      role="menuitem"
                      className="vlm-rail-xmenu-item"
                      onClick={() => {
                        if (isRail) { openTab('terminal'); return; }
                        setMenuOpen(false);
                        openTerminalDock();
                      }}
                    >
                      <SquareTerminal size={13} strokeWidth={1.75} className="shrink-0 opacity-75" />
                      <span className="min-w-0 flex-1 truncate text-left">{s.title}</span>
                    </button>
                  );
                })}
              </>
            )}
            {repoName && <div className="vlm-rail-xmenu-head">{tt('rail.onRepo', { repo: repoName })}</div>}
            <button type="button" role="menuitem" className="vlm-rail-xmenu-item" onClick={() => openTab('git')}>
              <GitBranch size={13} strokeWidth={1.75} className="shrink-0 opacity-75" />
              <span className="min-w-0 flex-1 truncate text-left">{tt('rail.git')}</span>
              {diffStat && (diffStat.added > 0 || diffStat.removed > 0) && (
                <span className="vlm-rail-xmenu-stat">
                  <span className="vlm-changes-plus">+{diffStat.added}</span>
                  <span className="vlm-changes-minus">−{diffStat.removed}</span>
                </span>
              )}
            </button>
            <button type="button" role="menuitem" className="vlm-rail-xmenu-item" onClick={() => openTab('preview')}>
              <Globe size={13} strokeWidth={1.75} className="shrink-0 opacity-75" />
              <span className="min-w-0 flex-1 truncate text-left">{tt('rail.browser')}</span>
              {previewUnseen && <span className="vlm-rail-xmenu-dot" />}
            </button>
            <button
              type="button"
              role="menuitem"
              className="vlm-rail-xmenu-item"
              onClick={() => openTab('terminal')}
            >
              <SquareTerminal size={13} strokeWidth={1.75} className="shrink-0 opacity-75" />
              <span className="min-w-0 flex-1 truncate text-left">
                {sessions.length > 0 ? tt('rail.terminals', { n: sessions.length }) : tt('rail.terminal')}
              </span>
            </button>
          </div>
        )}
      </aside>
    );
  }

  return (
    <aside
      className="vlm-rail vlm-rail--open"
      aria-label={tt('rail.aria')}
      style={{ width: `${shownWidth}px` }}
    >
      <div
        className="vlm-rail-resizer"
        onMouseDown={startResize}
        role="separator"
        aria-orientation="vertical"
        aria-label={tt('rail.resize')}
      />
      <div className="vlm-rail-tabs">
        {visibleTabs.map(({ id, icon: Icon, labelKey }) => {
          const active = tab === id;
          return (
            <button
              key={id}
              type="button"
              className={`vlm-rail-tab ${active ? 'is-active' : ''}`}
              title={active ? undefined : tt(labelKey)}
              aria-label={tt(labelKey)}
              onClick={() => setTab(id)}
            >
              <Icon size={14} strokeWidth={1.75} />
              {active && (
                <span className="vlm-rail-tab-label">
                  {id === 'terminal' ? terminalLabel : tt(labelKey)}
                </span>
              )}
              {id === 'preview' && previewUnseen && !active && <span className="vlm-rail-tab-dot" />}
              {id === 'git' && dirty > 0 && <span className="vlm-rail-tab-badge">{dirty}</span>}
            </button>
          );
        })}
        <div className="flex-1" />
        <button
          type="button"
          className="vlm-rail-tab"
          title={tt('rail.collapse')}
          aria-label={tt('rail.collapse')}
          onClick={() => setOpen(false)}
        >
          <ChevronsRight size={14} strokeWidth={1.75} />
        </button>
      </div>
      <div className={`vlm-rail-body ${tab === 'terminal' ? 'vlm-rail-body--flush' : ''}`}>
        {noWorkspace && tab !== 'preview' ? (
          <div className="vlm-rail-empty">{tt('rail.noWorkspace')}</div>
        ) : (
          <>
        {tab === 'git' && <ChangesPanel />}
        {tab === 'preview' && <PreviewPanel />}
        {/* A DEDICATED session — the dock filters its id out of the reattach
            sweep, so the one-PTY-two-xterms output split can't happen. */}
        {tab === 'terminal' && <RailTerminalPane />}
        {tab === 'artifacts' && <ArtifactsPanel />}
        {tab === 'brain' && (
          <Suspense fallback={null}>
            <MarginaliaPanel />
          </Suspense>
        )}
        {tab === 'editor' && <RailEditorPane />}
          </>
        )}
      </div>
    </aside>
  );
}
