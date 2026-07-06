import { useCallback, useEffect, useRef, useState } from 'react';
import { GitBranch, MonitorPlay, Globe, SquareTerminal, Files, ChevronsRight } from 'lucide-react';
import { useLayout, type RailTab } from '@/stores/layout';
import { useChat } from '@/stores/chat';
import { usePreview } from '@/stores/preview';
import { useProjects } from '@/stores/projects';
import { ChangesPanel } from './ChangesPanel';
import { RailFilesPanel } from './RailFilesPanel';
import { BrowserSnapshotPanel } from './BrowserSnapshotPanel';
import { PreviewPanel } from './PreviewPanel';
import { useT } from '@/i18n';

/**
 * HubRightRail — the Agents Window tool rail (Cursor register). Collapsed
 * it is a thin icon strip on the right edge; expanded it hosts one tool
 * panel at a time: Changes (working-tree diff review), Browser (agent
 * browser state), Terminal, Files. The chat column's centring is
 * independent of the rail — opening it never shifts message content.
 */

const TABS: ReadonlyArray<{ id: RailTab; icon: typeof GitBranch; labelKey: 'rail.git' | 'rail.preview' | 'rail.browser' | 'rail.terminal' | 'rail.files' }> = [
  { id: 'git', icon: GitBranch, labelKey: 'rail.git' },
  { id: 'preview', icon: MonitorPlay, labelKey: 'rail.preview' },
  { id: 'browser', icon: Globe, labelKey: 'rail.browser' },
  { id: 'terminal', icon: SquareTerminal, labelKey: 'rail.terminal' },
  { id: 'files', icon: Files, labelKey: 'rail.files' },
];

const RAIL_W_LS = 'vlm-rail-width';
const RAIL_MIN = 280;
// Roomy ceiling — the Preview tab wants real width to render a site legibly.
const RAIL_MAX = 720;
// Auto-open target for Preview: comfortable page width without swallowing the
// whole window.
const PREVIEW_MIN_W = 480;

export function HubRightRail() {
  const tt = useT();
  const [width, setWidth] = useState<number>(() => {
    const n = Number(localStorage.getItem(RAIL_W_LS));
    return Number.isFinite(n) && n >= RAIL_MIN && n <= RAIL_MAX ? n : 340;
  });
  const widthRef = useRef(width);
  widthRef.current = width;

  // Drag the left edge — the rail sits on the right, so dragging LEFT grows it.
  const startResize = useCallback((e: React.MouseEvent): void => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = widthRef.current;
    const move = (ev: MouseEvent): void => {
      const next = Math.min(RAIL_MAX, Math.max(RAIL_MIN, startW + (startX - ev.clientX)));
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

  // No workspace: the rail still renders (the user must always SEE the
  // Agents Window shell — an invisible rail reads as a missing feature).
  // Workspace-bound tabs show an empty state instead.
  const noWorkspace = !workspaceRoot;

  if (!open) {
    return (
      <aside className="vlm-rail vlm-rail--collapsed" aria-label={tt('rail.aria')}>
        {TABS.map(({ id, icon: Icon, labelKey }) => (
          <button
            key={id}
            type="button"
            className="vlm-rail-icon"
            title={tt(labelKey)}
            aria-label={tt(labelKey)}
            onClick={() => {
              // Opening the section IS the point of the click — a tab switch
              // on an invisible panel read as a dead button.
              setTab(id);
              setOpen(true);
            }}
          >
            <Icon size={15} strokeWidth={1.75} />
            {id === 'preview' && previewUnseen && <span className="vlm-rail-tab-dot" />}
          </button>
        ))}
      </aside>
    );
  }

  return (
    <aside
      className="vlm-rail vlm-rail--open"
      aria-label={tt('rail.aria')}
      style={{ width: `${width}px` }}
    >
      <div
        className="vlm-rail-resizer"
        onMouseDown={startResize}
        role="separator"
        aria-orientation="vertical"
        aria-label={tt('rail.resize')}
      />
      <div className="vlm-rail-tabs">
        {TABS.map(({ id, icon: Icon, labelKey }) => (
          <button
            key={id}
            type="button"
            className={`vlm-rail-tab ${tab === id ? 'is-active' : ''}`}
            title={tt(labelKey)}
            aria-label={tt(labelKey)}
            onClick={() => setTab(id)}
          >
            <Icon size={14} strokeWidth={1.75} />
            {id === 'preview' && previewUnseen && tab !== 'preview' && <span className="vlm-rail-tab-dot" />}
          </button>
        ))}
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
      {repoName && <div className="vlm-rail-repo">{tt('rail.onRepo', { repo: repoName })}</div>}
      <div className="vlm-rail-body">
        {noWorkspace && tab !== 'browser' && tab !== 'preview' ? (
          <div className="vlm-rail-empty">{tt('rail.noWorkspace')}</div>
        ) : (
          <>
        {tab === 'git' && <ChangesPanel />}
        {tab === 'preview' && <PreviewPanel />}
        {/* Bridge, not embed — PTY sessions live in one main-side pool and
            TerminalPanel reattaches ALL survivors on mount; a second xterm
            on the same pty splits its output stream. */}
        {tab === 'terminal' && (
          <div className="vlm-rail-empty">
            <button
              type="button"
              className="vlm-rail-open-btn"
              onClick={() =>
                window.dispatchEvent(
                  new KeyboardEvent('keydown', { key: '`', ctrlKey: true, bubbles: true })
                )
              }
            >
              {tt('rail.openTerminal')}
            </button>
          </div>
        )}
        {tab === 'files' && <RailFilesPanel />}
        {tab === 'browser' && <BrowserSnapshotPanel />}
          </>
        )}
      </div>
    </aside>
  );
}
