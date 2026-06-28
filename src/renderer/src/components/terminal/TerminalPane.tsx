/**
 * TerminalPane — multi-tab PTY terminal backed by xterm.js.
 *
 * Phase 12A additions:
 *  - Split pane layout: multiple independent splits, each with its own
 *    tab strip. Horizontal (Cmd+Shift+\) and vertical (Cmd+Shift+-) splits.
 *  - Scrollback search via @xterm/addon-search. Cmd+F opens the search bar
 *    inside the active split; Esc closes it.
 *
 * Architecture:
 *  - One xterm Terminal instance per session, keyed by session id.
 *  - When a tab is active its xterm instance is mounted into the DOM.
 *  - When a tab is inactive the xterm instance is kept alive but
 *    detached — we re-attach it on switch to avoid a re-render flash.
 *  - Output for inactive tabs accumulates in the store buffer; on
 *    re-mount we write the full buffer to catch the xterm up.
 */

import React, { useEffect, useRef, useCallback, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon } from '@xterm/addon-search';
import { WebglAddon } from '@xterm/addon-webgl';
import { Settings, SplitSquareHorizontal, SplitSquareVertical } from 'lucide-react';
import { useTerminal } from '@/stores/terminal';
import { useLayout } from '@/stores/layout';
import { ResizeHandle } from '@/components/ResizeHandle';
import type { TerminalSessionMeta, TerminalOutputChunk, TerminalExitEvent, TerminalProfile } from '@shared/types';

import '@xterm/xterm/css/xterm.css';

/* ------------------------------------------------------------------ */
/* SearchAddon — optional, degrade gracefully if instantiation fails   */
/* ------------------------------------------------------------------ */

/** Narrow interface used by our search bar — avoids importing xterm addon types. */
interface ISearchAddon {
  findNext(
    term: string,
    opts?: { caseSensitive?: boolean; regex?: boolean; wholeWord?: boolean }
  ): boolean;
  findPrevious(
    term: string,
    opts?: { caseSensitive?: boolean; regex?: boolean; wholeWord?: boolean }
  ): boolean;
  dispose(): void;
}

/** True when @xterm/addon-search is available (static import succeeded). */
const searchAddonAvailable = SearchAddon != null;

/* ------------------------------------------------------------------ */
/* xterm theme — charcoal monokrom, true to the Vellum palette         */
/* ------------------------------------------------------------------ */
const XTERM_THEME = {
  background: '#0e0e0e',
  foreground: '#e8e8e8',
  cursor: '#ffffff',
  cursorAccent: '#0e0e0e',
  selectionBackground: 'rgba(255,255,255,0.18)',
  black: '#1a1a1a',
  red: '#ee0000',
  green: '#50e3c2',
  yellow: '#f5a623',
  blue: '#6699cc',
  magenta: '#c586c0',
  cyan: '#4ec9b0',
  white: '#e8e8e8',
  brightBlack: '#525252',
  brightRed: '#ff4444',
  brightGreen: '#7de8d3',
  brightYellow: '#ffc266',
  brightBlue: '#88bbee',
  brightMagenta: '#d7a0d7',
  brightCyan: '#7edbcb',
  brightWhite: '#ffffff'
};

/* ------------------------------------------------------------------ */
/* Per-session xterm handle                                             */
/* ------------------------------------------------------------------ */
interface XTermHandle {
  term: Terminal;
  fit: FitAddon;
  search: ISearchAddon | null;
  webgl: WebglAddon | null;
  /** True once we've written the historical buffer from the store. */
  hydrated: boolean;
}

// Map lives outside React so it's not subject to re-render lifecycles.
const termInstances = new Map<string, XTermHandle>();

function getOrCreateXTerm(id: string): XTermHandle {
  let h = termInstances.get(id);
  if (!h) {
    const term = new Terminal({
      fontFamily: '"Geist Mono Variable", "Cascadia Code", "JetBrains Mono", monospace',
      fontSize: 12.5,
      lineHeight: 1.45,
      letterSpacing: 0,
      theme: XTERM_THEME,
      cursorBlink: true,
      cursorStyle: 'bar',
      scrollback: 3000,
      allowTransparency: false,
      convertEol: true
    });
    const fit = new FitAddon();
    term.loadAddon(fit);

    let search: ISearchAddon | null = null;
    if (searchAddonAvailable) {
      try {
        const addon = new SearchAddon();
        term.loadAddon(addon);
        search = addon as ISearchAddon;
      } catch {
        search = null;
      }
    }

    h = { term, fit, search, webgl: null, hydrated: false };
    termInstances.set(id, h);
  }
  return h;
}

function destroyXTerm(id: string): void {
  const h = termInstances.get(id);
  if (h) {
    try { h.webgl?.dispose(); } catch { /* already disposed */ }
    try { h.search?.dispose(); } catch { /* already disposed */ }
    try { h.term.dispose(); } catch { /* already disposed */ }
    termInstances.delete(id);
  }
}

/* ------------------------------------------------------------------ */
/* Split model — ephemeral, not persisted                              */
/* ------------------------------------------------------------------ */

/** A reference to a session within a split. */
type SessionRef = string; // session id

interface TerminalSplit {
  id: string;
  /** IDs of sessions in this split's tab strip. */
  sessionIds: SessionRef[];
  activeSessionId: string | null;
  /** Layout of this split relative to others. */
  layout: 'h' | 'v';
}

function makeSplitId(): string {
  return `split-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

/* ------------------------------------------------------------------ */
/* Tab chip                                                             */
/* ------------------------------------------------------------------ */
interface TabChipProps {
  meta: TerminalSessionMeta;
  active: boolean;
  onSelect: () => void;
  onClose: () => void;
}

function TabChip({ meta, active, onSelect, onClose }: TabChipProps): React.ReactElement {
  return (
    <button
      onClick={onSelect}
      className="vlm-term-tab"
      data-active={active}
      title={meta.title}
    >
      <span className="vlm-term-tab-title">{meta.title}</span>
      <span
        className="vlm-term-tab-close"
        role="button"
        aria-label={`Close ${meta.title}`}
        onClick={(e) => {
          e.stopPropagation();
          onClose();
        }}
      >
        ×
      </span>
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* SearchBar — floats at top of a terminal split                       */
/* ------------------------------------------------------------------ */
interface SearchBarProps {
  sessionId: string;
  onClose: () => void;
}

function SearchBar({ sessionId, onClose }: SearchBarProps): React.ReactElement {
  const [query, setQuery] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [useRegex, setUseRegex] = useState(false);
  const [matchCount, setMatchCount] = useState<number | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Focus input on mount
  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const searchOpts = { caseSensitive, regex: useRegex };

  const findNext = useCallback(() => {
    if (!query) return;
    const h = termInstances.get(sessionId);
    if (!h?.search) return;
    const found = h.search.findNext(query, searchOpts);
    setMatchCount(found ? 1 : 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, sessionId, caseSensitive, useRegex]);

  const findPrev = useCallback(() => {
    if (!query) return;
    const h = termInstances.get(sessionId);
    if (!h?.search) return;
    const found = h.search.findPrevious(query, searchOpts);
    setMatchCount(found ? 1 : 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, sessionId, caseSensitive, useRegex]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
      // Return focus to xterm
      const h = termInstances.get(sessionId);
      if (h?.hydrated) h.term.focus();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (e.shiftKey) {
        findPrev();
      } else {
        findNext();
      }
    }
  };

  const handleQueryChange = (e: React.ChangeEvent<HTMLInputElement>): void => {
    const val = e.target.value;
    setQuery(val);
    setMatchCount(null);
    if (!val) return;
    // Live search on type
    const h = termInstances.get(sessionId);
    if (!h?.search) return;
    const found = h.search.findNext(val, { caseSensitive, regex: useRegex });
    setMatchCount(found ? 1 : 0);
  };

  return (
    <div className="vlm-terminal-search-bar">
      <input
        ref={inputRef}
        className="vlm-terminal-search-input"
        type="text"
        value={query}
        onChange={handleQueryChange}
        onKeyDown={handleKeyDown}
        placeholder="Search…"
        spellCheck={false}
        autoComplete="off"
      />
      {matchCount !== null && (
        <span className="vlm-terminal-search-count">
          {matchCount > 0 ? 'found' : 'no match'}
        </span>
      )}
      <button
        className="vlm-terminal-search-toggle"
        data-active={caseSensitive}
        onClick={() => setCaseSensitive((v) => !v)}
        title="Case sensitive"
        aria-label="Toggle case sensitive"
      >
        Aa
      </button>
      <button
        className="vlm-terminal-search-toggle"
        data-active={useRegex}
        onClick={() => setUseRegex((v) => !v)}
        title="Regular expression"
        aria-label="Toggle regex"
      >
        .*
      </button>
      <button
        className="vlm-terminal-search-nav"
        onClick={findPrev}
        aria-label="Previous match"
        title="Previous (Shift+Enter)"
        disabled={!query}
      >
        ↑
      </button>
      <button
        className="vlm-terminal-search-nav"
        onClick={findNext}
        aria-label="Next match"
        title="Next (Enter)"
        disabled={!query}
      >
        ↓
      </button>
      <button
        className="vlm-terminal-search-close"
        onClick={onClose}
        aria-label="Close search"
        title="Close (Esc)"
      >
        ×
      </button>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* XTermViewport — mounts/unmounts a single xterm instance             */
/* ------------------------------------------------------------------ */
interface XTermViewportProps {
  sessionId: string;
  initialBuffer: string;
}

function XTermViewport({ sessionId, initialBuffer }: XTermViewportProps): React.ReactElement {
  const containerRef = useRef<HTMLDivElement>(null);
  const roRef = useRef<ResizeObserver | null>(null);

  useEffect(() => {
    if (!containerRef.current) return;
    const container = containerRef.current;
    const h = getOrCreateXTerm(sessionId);

    // Open (attach) the xterm instance into this DOM node.
    h.term.open(container);

    // GPU-accelerated rendering. The default DOM renderer chokes on full-screen
    // TUIs (e.g. Claude Code) that repaint the whole grid continuously. WebGL
    // offloads to the GPU; on context loss we dispose and fall back to DOM.
    if (!h.webgl) {
      try {
        const webgl = new WebglAddon();
        webgl.onContextLoss(() => {
          try { webgl.dispose(); } catch { /* already disposed */ }
          const handle = termInstances.get(sessionId);
          if (handle) handle.webgl = null;
        });
        h.term.loadAddon(webgl);
        h.webgl = webgl;
      } catch {
        h.webgl = null; // WebGL unavailable — DOM renderer stays active.
      }
    }

    // Hydrate with buffered output if this is first mount or re-mount.
    if (!h.hydrated && initialBuffer) {
      h.term.write(initialBuffer);
      h.hydrated = true;
    } else if (!h.hydrated) {
      h.hydrated = true;
    }

    const refit = (): void => {
      try {
        h.fit.fit();
        const dims = h.fit.proposeDimensions();
        if (dims) {
          window.api.terminal.resize(sessionId, dims.cols, dims.rows);
        }
      } catch { /* container zero-sized or torn down */ }
    };

    // Fit on initial mount, then again once the monospace webfont has
    // loaded — the first fit measures cell width with a fallback font (wider
    // glyphs → fewer columns), leaving the right side blank once the real
    // Geist Mono swaps in. A short delayed pass covers the dock's open
    // transition settling.
    requestAnimationFrame(refit);
    const fitTimer = setTimeout(refit, 150);
    void document.fonts?.ready.then(refit).catch(() => { /* fonts API absent */ });

    // Wire user keystrokes → IPC.
    const dataSub = h.term.onData((data) => {
      window.api.terminal.write(sessionId, data);
    });

    // ResizeObserver → refit, coalesced to one fit per frame. Dock-height
    // drags fire a burst of resize callbacks; fit() forces an xterm reflow,
    // so running it raw per callback stutters the drag.
    let roRaf = 0;
    const ro = new ResizeObserver(() => {
      if (roRaf) return;
      roRaf = requestAnimationFrame(() => { roRaf = 0; refit(); });
    });
    ro.observe(container);
    roRef.current = ro;

    return () => {
      clearTimeout(fitTimer);
      if (roRaf) cancelAnimationFrame(roRaf);
      dataSub.dispose();
      ro.disconnect();
      roRef.current = null;
      // Mark hydrated=false so we replay the updated store buffer on re-mount.
      const h2 = termInstances.get(sessionId);
      if (h2) {
        h2.hydrated = false;
        // The WebGL addon binds to this container's canvas; once the node is
        // unmounted that binding is stale. Dispose so re-mount loads a fresh
        // renderer against the new container.
        try { h2.webgl?.dispose(); } catch { /* already disposed */ }
        h2.webgl = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId]);

  return (
    <div
      ref={containerRef}
      className="vlm-terminal-host"
      style={{ height: '100%', width: '100%' }}
    />
  );
}

/* ------------------------------------------------------------------ */
/* ProfileDropdown — shown when "+" is clicked in a split tab strip    */
/* ------------------------------------------------------------------ */
interface ProfileDropdownProps {
  profiles: TerminalProfile[];
  onSelect: (profileId: string) => void;
  onConfigureProfiles: () => void;
  onClose: () => void;
  anchorRef: React.RefObject<HTMLButtonElement | null>;
}

function ProfileDropdown({
  profiles,
  onSelect,
  onConfigureProfiles,
  onClose,
  anchorRef
}: ProfileDropdownProps): React.ReactElement {
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handlePointer = (e: PointerEvent): void => {
      if (
        menuRef.current &&
        !menuRef.current.contains(e.target as Node) &&
        anchorRef.current &&
        !anchorRef.current.contains(e.target as Node)
      ) {
        onClose();
      }
    };
    const handleKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('pointerdown', handlePointer);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('pointerdown', handlePointer);
      document.removeEventListener('keydown', handleKey);
    };
  }, [onClose, anchorRef]);

  return (
    <div
      ref={menuRef}
      className="vlm-terminal-profile-dropdown"
      role="menu"
      aria-label="Terminal profiles"
    >
      {profiles.length === 0 ? (
        <div className="px-3 py-2 text-[11.5px] text-text-muted">No profiles detected</div>
      ) : (
        profiles.map((p) => (
          <button
            key={p.id}
            type="button"
            role="menuitem"
            className="vlm-terminal-profile-row"
            onClick={() => {
              onSelect(p.id);
              onClose();
            }}
          >
            <span className="flex-1 text-left text-[12.5px] text-text-primary">{p.name}</span>
            {p.builtin && (
              <span className="font-mono text-[9.5px] uppercase tracking-[0.12em] text-text-muted">
                built-in
              </span>
            )}
          </button>
        ))
      )}
      <div className="border-t border-border-faint" />
      <button
        type="button"
        role="menuitem"
        className="vlm-terminal-profile-row"
        onClick={() => {
          onConfigureProfiles();
          onClose();
        }}
      >
        <Settings className="h-3 w-3 text-text-tertiary" />
        <span className="text-[12px] text-text-tertiary">Configure profiles…</span>
      </button>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* SplitPanel — one independent terminal split                         */
/* ------------------------------------------------------------------ */
interface SplitPanelProps {
  split: TerminalSplit;
  sessions: TerminalSessionMeta[];
  outputBuffers: Map<string, string>;
  isActive: boolean;
  onActivate: () => void;
  onTabSelect: (splitId: string, sessionId: string) => void;
  onTabClose: (splitId: string, sessionId: string) => void;
  onNew: (splitId: string, profileId?: string) => void;
  onClose: (splitId: string) => void;
  onSplit: (layout: 'h' | 'v') => void;
  canClose: boolean;
  profiles: TerminalProfile[];
  onConfigureProfiles: () => void;
}

function SplitPanel({
  split,
  sessions,
  outputBuffers,
  isActive,
  onActivate,
  onTabSelect,
  onTabClose,
  onNew,
  onClose,
  onSplit,
  canClose,
  profiles,
  onConfigureProfiles
}: SplitPanelProps): React.ReactElement {
  const [searchOpen, setSearchOpen] = useState(false);
  const [showProfileDropdown, setShowProfileDropdown] = useState(false);
  const newBtnRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const splitSessions = sessions.filter((s) => split.sessionIds.includes(s.id) && !s.agent);
  const activeBuffer = split.activeSessionId
    ? (outputBuffers.get(split.activeSessionId) ?? '')
    : '';

  // Cmd+F on this panel opens search
  useEffect(() => {
    const el = panelRef.current;
    if (!el) return;
    const handler = (e: KeyboardEvent): void => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'f') {
        // Only intercept if the event originated within this panel
        // or if this split is active
        if (isActive || (e.target instanceof Node && el.contains(e.target))) {
          if (split.activeSessionId && searchAddonAvailable) {
            e.preventDefault();
            setSearchOpen(true);
          }
        }
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [isActive, split.activeSessionId]);

  const handleCloseSearch = useCallback(() => {
    setSearchOpen(false);
    if (split.activeSessionId) {
      const h = termInstances.get(split.activeSessionId);
      if (h?.hydrated) h.term.focus();
    }
  }, [split.activeSessionId]);

  return (
    <div
      ref={panelRef}
      className={`vlm-terminal-split${isActive ? ' is-active-split' : ''}`}
      onClick={onActivate}
    >
      {/* Tab strip */}
      <div className="vlm-terminal-tabstrip">
        <div className="vlm-terminal-tabs">
          {splitSessions.map((meta) => (
            <TabChip
              key={meta.id}
              meta={meta}
              active={meta.id === split.activeSessionId}
              onSelect={() => onTabSelect(split.id, meta.id)}
              onClose={() => onTabClose(split.id, meta.id)}
            />
          ))}
        </div>
        <div className="relative">
          <button
            ref={newBtnRef}
            className="vlm-terminal-new-btn"
            onClick={(e) => {
              e.stopPropagation();
              if (profiles.length > 0) {
                setShowProfileDropdown((v) => !v);
              } else {
                onNew(split.id);
              }
            }}
            aria-label="New terminal"
            title="New terminal"
          >
            +
          </button>
          {showProfileDropdown && (
            <ProfileDropdown
              profiles={profiles}
              onSelect={(profileId) => {
                onNew(split.id, profileId);
              }}
              onConfigureProfiles={onConfigureProfiles}
              onClose={() => setShowProfileDropdown(false)}
              anchorRef={newBtnRef}
            />
          )}
        </div>
        <button
          className="vlm-terminal-split-btn"
          onClick={(e) => { e.stopPropagation(); onSplit('h'); }}
          aria-label="Split terminal right"
          title="Split right (Ctrl+Shift+\\)"
        >
          <SplitSquareHorizontal className="h-3.5 w-3.5" strokeWidth={1.8} />
        </button>
        <button
          className="vlm-terminal-split-btn"
          onClick={(e) => { e.stopPropagation(); onSplit('v'); }}
          aria-label="Split terminal down"
          title="Split down (Ctrl+Shift+-)"
        >
          <SplitSquareVertical className="h-3.5 w-3.5" strokeWidth={1.8} />
        </button>
        {canClose && (
          <button
            className="vlm-terminal-split-close"
            onClick={(e) => { e.stopPropagation(); onClose(split.id); }}
            aria-label="Close split"
            title="Close split"
          >
            ×
          </button>
        )}
      </div>

      {/* Body */}
      <div className="vlm-terminal-body">
        {searchOpen && split.activeSessionId && (
          <SearchBar sessionId={split.activeSessionId} onClose={handleCloseSearch} />
        )}
        {split.activeSessionId ? (
          <XTermViewport
            key={split.activeSessionId}
            sessionId={split.activeSessionId}
            initialBuffer={activeBuffer}
          />
        ) : (
          <div className="vlm-terminal-empty">
            <span className="vlm-terminal-empty-label">Bir terminal aç</span>
            <button className="vlm-terminal-empty-btn" onClick={(e) => { e.stopPropagation(); onNew(split.id, undefined); }}>
              +
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* TerminalPane                                                         */
/* ------------------------------------------------------------------ */
export function TerminalPane(): React.ReactElement {
  // Select narrowly: subscribing to the whole store (incl. outputBuffers)
  // would re-render the entire pane on every PTY chunk. Output is written to
  // xterm imperatively, so the component only needs to react to session
  // list changes. outputBuffers is read imperatively where needed (mount-only).
  const sessions = useTerminal((s) => s.sessions);
  const addSession = useTerminal((s) => s.addSession);
  const removeSession = useTerminal((s) => s.removeSession);
  const appendOutput = useTerminal((s) => s.appendOutput);
  const toggleTerminal = useLayout((s) => s.toggleTerminal);

  const [profiles, setProfiles] = useState<TerminalProfile[]>([]);

  // Load profiles on mount
  useEffect(() => {
    window.api.terminal
      .listProfiles()
      .then((p) => setProfiles(p))
      .catch(() => { /* profiles unavailable */ });
  }, []);

  const handleConfigureProfiles = useCallback(() => {
    // Fire the registered command so App.tsx opens the Settings overlay.
    import('@/lib/commands').then(({ commandRegistry }) => {
      void commandRegistry.get('view.openSettings')?.run();
    }).catch(() => { /* ignore */ });
  }, []);

  // Splits state — ephemeral, not persisted
  const [splits, setSplits] = useState<TerminalSplit[]>([
    { id: makeSplitId(), sessionIds: [], activeSessionId: null, layout: 'h' }
  ]);
  // splits[0] is always present (initialized with one element above).
  const [activeSplitId, setActiveSplitId] = useState<string>(splits[0]!.id);
  // Sizes for resize handles (px). For n splits we store n-1 sizes.
  // We use the first split's size for the h-split case; vertical splits
  // distribute evenly (tracked by flex weights approximated by px sizes).
  const [splitSizes, setSplitSizes] = useState<number[]>([]);

  // Determine if splits are laid out horizontally or vertically.
  // All splits share the same orientation; second split's layout field drives this.
  const splitOrientation: 'h' | 'v' = (splits.length > 1 ? splits[1]?.layout : undefined) ?? 'h';

  /* -- Sync: when a session is added to the store, put it in the
        active split if it's not yet claimed by any split.            */
  useEffect(() => {
    const claimed = new Set(splits.flatMap((sp) => sp.sessionIds));
    const unclaimed = sessions.filter((s) => !s.agent && !claimed.has(s.id));
    if (unclaimed.length === 0) return;

    setSplits((prev) => {
      const target = prev.find((sp) => sp.id === activeSplitId) ?? prev[prev.length - 1];
      if (!target) return prev;
      return prev.map((sp) => {
        if (sp.id !== target.id) return sp;
        const newIds = [...sp.sessionIds, ...unclaimed.map((s) => s.id)];
        const firstUnclaimed = unclaimed[0];
        const newActive = sp.activeSessionId ?? (firstUnclaimed ? firstUnclaimed.id : null);
        return { ...sp, sessionIds: newIds, activeSessionId: newActive };
      });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessions]);

  /* -- Subscribe to PTY output + exit broadcasts ------------------- */
  useEffect(() => {
    // Write to xterm immediately (real-time display) but coalesce the offline
    // store buffer to one update per frame. A full-screen TUI emits thousands
    // of chunks/sec; updating the store (Map copy + 100 KB slice) per chunk
    // was the jank. The store buffer is only read on remount, so a frame's
    // latency is invisible.
    const pending = new Map<string, string>();
    let flushRaf = 0;
    const flushPending = (): void => {
      flushRaf = 0;
      for (const [id, data] of pending) appendOutput(id, data);
      pending.clear();
    };

    const unsubOutput = window.api.terminal.onOutput((chunk: TerminalOutputChunk) => {
      const h = termInstances.get(chunk.id);
      if (h && h.hydrated) {
        h.term.write(chunk.data);
      }
      pending.set(chunk.id, (pending.get(chunk.id) ?? '') + chunk.data);
      if (!flushRaf) flushRaf = requestAnimationFrame(flushPending);
    });

    const unsubExit = window.api.terminal.onExit((event: TerminalExitEvent) => {
      const h = termInstances.get(event.id);
      if (h) {
        const exitLine =
          event.code === 0
            ? '\r\n\x1b[2m[process exited 0]\x1b[0m\r\n'
            : `\r\n\x1b[2m[process exited ${event.code ?? 'killed'}]\x1b[0m\r\n`;
        h.term.write(exitLine);
        appendOutput(event.id, exitLine);
      }
    });

    // Global keyboard shortcuts
    const handleKeyDown = (e: KeyboardEvent): void => {
      const meta = e.metaKey || e.ctrlKey;

      // Ctrl+` / Cmd+` → close terminal pane
      if (e.key === '`' && meta) {
        e.preventDefault();
        toggleTerminal(false);
        return;
      }

      // Cmd+Shift+\ → split right (horizontal)
      if (meta && e.shiftKey && e.key === '\\') {
        e.preventDefault();
        addSplit('h');
        return;
      }

      // Cmd+Shift+- → split down (vertical)
      if (meta && e.shiftKey && e.key === '-') {
        e.preventDefault();
        addSplit('v');
        return;
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      if (flushRaf) cancelAnimationFrame(flushRaf);
      flushPending();
      unsubOutput();
      unsubExit();
      window.removeEventListener('keydown', handleKeyDown);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appendOutput, toggleTerminal]);

  /* -- Recover sessions on mount; spawn one if none exist ----------- */
  useEffect(() => {
    window.api.terminal
      .list()
      .then(async (metas) => {
        const live = metas.filter((m) => !sessions.find((s) => s.id === m.id));
        for (const meta of live) {
          addSession(meta);
        }
        // Fresh open with no recoverable session — give the user a live shell
        // immediately instead of an empty pane.
        if (metas.length === 0 && sessions.length === 0) {
          const meta = await window.api.terminal.create({ title: 'Terminal' });
          addSession(meta);
        }
      })
      .catch(() => { /* terminal backend unavailable */ });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* -- Split operations -------------------------------------------- */

  const addSplit = useCallback(
    (layout: 'h' | 'v') => {
      const newSplit: TerminalSplit = {
        id: makeSplitId(),
        sessionIds: [],
        activeSessionId: null,
        layout
      };
      setSplits((prev) => {
        // When adding a second split, initialize sizes for equal distribution
        if (prev.length === 1) {
          setSplitSizes([400]);
        }
        return [...prev, newSplit];
      });
      setActiveSplitId(newSplit.id);
      // Immediately create a new session in the new split
      window.api.terminal
        .create({ title: 'Terminal', profileId: undefined })
        .then((meta: TerminalSessionMeta) => {
          addSession(meta);
          setSplits((prev) =>
            prev.map((sp) =>
              sp.id === newSplit.id
                ? { ...sp, sessionIds: [meta.id], activeSessionId: meta.id }
                : sp
            )
          );
        })
        .catch(() => { /* spawn failed */ });
    },
    [addSession]
  );

  const removeSplit = useCallback(
    (splitId: string) => {
      setSplits((prev) => {
        if (prev.length <= 1) return prev;
        const filtered = prev.filter((sp) => sp.id !== splitId);
        // If we removed the active split, activate the last remaining
        if (activeSplitId === splitId) {
          const last = filtered[filtered.length - 1];
          if (last) setActiveSplitId(last.id);
        }
        setSplitSizes((sizes) => sizes.slice(0, filtered.length - 1));
        return filtered;
      });
    },
    [activeSplitId]
  );

  /* -- Tab operations --------------------------------------------- */

  const handleTabSelect = useCallback((splitId: string, sessionId: string) => {
    setSplits((prev) =>
      prev.map((sp) =>
        sp.id === splitId ? { ...sp, activeSessionId: sessionId } : sp
      )
    );
    setActiveSplitId(splitId);
  }, []);

  const handleTabClose = useCallback(
    async (splitId: string, sessionId: string) => {
      destroyXTerm(sessionId);
      removeSession(sessionId);
      await window.api.terminal.dispose(sessionId).catch(() => { /* already dead */ });

      setSplits((prev) =>
        prev.map((sp) => {
          if (sp.id !== splitId) return sp;
          const remaining = sp.sessionIds.filter((id) => id !== sessionId);
          const newActive =
            sp.activeSessionId === sessionId
              ? (remaining[remaining.length - 1] ?? null)
              : sp.activeSessionId;
          return { ...sp, sessionIds: remaining, activeSessionId: newActive };
        })
      );
    },
    [removeSession]
  );

  const handleNew = useCallback(
    async (splitId: string, profileId?: string) => {
      const profileName = profileId
        ? profiles.find((p) => p.id === profileId)?.name
        : undefined;
      const meta: TerminalSessionMeta = await window.api.terminal.create({
        title: profileName ?? 'Terminal',
        profileId
      });
      addSession(meta);
      setSplits((prev) =>
        prev.map((sp) =>
          sp.id === splitId
            ? {
                ...sp,
                sessionIds: [...sp.sessionIds, meta.id],
                activeSessionId: meta.id
              }
            : sp
        )
      );
      setActiveSplitId(splitId);
    },
    [addSession]
  );

  /* ---------------------------------------------------------------- */
  /* Render                                                             */
  /* ---------------------------------------------------------------- */

  const isHorizontal = splitOrientation === 'h' || splits.length <= 1;

  return (
    <div className="flex h-full flex-col" data-vlm-terminal-pane>
      <div className={`vlm-terminal-pane vlm-terminal-splits-root vlm-terminal-splits--${isHorizontal ? 'h' : 'v'} flex-1 min-h-0`}>
      {splits.map((split, idx) => {
        const isLast = idx === splits.length - 1;
        const showHandle = !isLast && splits.length > 1;

        // Size of this split panel
        const size = splitSizes[idx];
        const sizeStyle: React.CSSProperties =
          splits.length > 1 && size !== undefined
            ? isHorizontal
              ? { width: size, minWidth: 160, flexShrink: 0 }
              : { height: size, minHeight: 80, flexShrink: 0 }
            : { flex: 1, minWidth: 160, minHeight: 80 };

        return (
          <React.Fragment key={split.id}>
            <div style={sizeStyle} className="vlm-terminal-split-wrapper">
              <SplitPanel
                split={split}
                sessions={sessions}
                outputBuffers={useTerminal.getState().outputBuffers}
                isActive={split.id === activeSplitId}
                onActivate={() => setActiveSplitId(split.id)}
                onTabSelect={handleTabSelect}
                onTabClose={handleTabClose}
                onNew={handleNew}
                onClose={removeSplit}
                onSplit={addSplit}
                canClose={splits.length > 1}
                profiles={profiles}
                onConfigureProfiles={handleConfigureProfiles}
              />
            </div>
            {showHandle && (
              <ResizeHandle
                orientation={isHorizontal ? 'vertical' : 'horizontal'}
                value={size ?? 400}
                min={isHorizontal ? 160 : 80}
                max={isHorizontal ? 1200 : 800}
                onChange={(next) => {
                  setSplitSizes((prev) => {
                    const updated = [...prev];
                    updated[idx] = next;
                    return updated;
                  });
                }}
              />
            )}
          </React.Fragment>
        );
      })}
      </div>
    </div>
  );
}
