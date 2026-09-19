import { useCallback, useEffect, useRef, useState } from 'react';
// xterm + addons are ~450 kB of the renderer bundle and only matter once the
// panel is first opened — they're dynamic-imported inside the create effect.
// Types are free; the CSS is tiny and must be present before first paint.
import type { Terminal } from '@xterm/xterm';
import type { FitAddon } from '@xterm/addon-fit';
import type { TerminalProfile } from '@shared/types';
import '@xterm/xterm/css/xterm.css';
import {
  Eraser,
  ChevronDown,
  Maximize2,
  MessageSquareShare,
  Minimize2,
  Minus,
  Plus,
  RotateCw,
  SquareTerminal,
  TriangleAlert,
  WandSparkles,
  X,
} from 'lucide-react';
import { TerminalAskBar } from './TerminalAskBar';
import { TerminalFailBar } from './TerminalFailBar';
import { oscCommandExit } from '@/lib/osc133';
import { terminalChatSource, selectionToPrompt } from '@/lib/terminal-selection';
import { ChatRowMenu } from '@/components/hub/ChatRowMenu';
import { useChat } from '@/stores/chat';
import { useTerminal } from '@/stores/terminal';
import { cn } from '@/lib/cn';
import { toast } from '@/lib/toast';
import { getRailTerminalSessionId } from '@/lib/rail-terminal-session';
import { t, useT } from '@/i18n';

/**
 * TerminalPanel — bottom-docked, toggleable, TABBED xterm.js terminal wired to
 * the main-process PTY (TerminalManager via window.api.terminal.*).
 *
 * Sessions live in main and OUTLIVE this component: closing a tab disposes its
 * pty explicitly, but a renderer reload (or crash reboot) leaves every shell
 * running — on mount the panel lists the surviving user sessions and reattaches
 * one tab per session, replaying each buffered output tail. Only a workspace
 * change disposes sessions wholesale.
 */

// Monochrome xterm theme — the app's cool graphite surface, ink caret, and a
// desaturated ANSI 16 (not the default garish set) pulled toward the same
// neutral axis as the rest of the palette.
const INK_GILT_THEME = {
  background: '#101010',
  foreground: '#E6E8EA',
  cursor: '#E6E8EA',
  cursorAccent: '#101010',
  selectionBackground: 'rgba(230,232,234,0.18)',
  black: '#33373A',
  red: '#BE6660',
  green: '#74A08C',
  yellow: '#C2A36B',
  blue: '#6E8CA8',
  magenta: '#A07C9E',
  cyan: '#6FA0A8',
  white: '#A0A5AB',
  brightBlack: '#4C5157',
  brightRed: '#CE7A74',
  brightGreen: '#8DB8A4',
  brightYellow: '#D3B77F',
  brightBlue: '#87A2BC',
  brightMagenta: '#B893B6',
  brightCyan: '#84B4BD',
  brightWhite: '#E6E8EA',
} as const;

/**
 * When to measure the box again after a terminal appears.
 *
 * The panel animates its height over 200ms and the view mounts inside that
 * animation, so the first measurement is of a box that is still moving — and
 * the shell is born believing a row count it never settles on. A full-screen
 * program then anchors its prompt below the visible area, and only a drag puts
 * it right, because a drag was the one thing that measured again.
 *
 * `refit` sends nothing when the geometry has not moved, so on a terminal that
 * opened cleanly these cost two measurements and no IPC.
 */
const SETTLE_REFITS_MS = [260, 700] as const;

/** How much of the centre column a DRAGGED panel may take before it becomes
 *  full-screen. Past this there is no longer a usable conversation above it,
 *  so the honest state is "covering the composer" rather than "1cm of chat". */
const FULL_THRESHOLD = 0.94;

/** How many frames `vlm-terminal-type` waits for a freshly opened panel to
 *  create its pty before giving up. The view mounts, creates the session and
 *  back-fills its id; ~10 frames is a sixth of a second and covers a cold
 *  open without leaving a stuck callback behind. */
const TYPE_SESSION_FRAMES = 10;

interface Tab {
  /** Stable React key — survives the placeholder → real-session transition. */
  key: string;
  /** Null until the view has created the pty (fresh tabs are created at the
   *  fitted size INSIDE the view, so the shell is born at real dimensions). */
  sessionId: string | null;
  dead: boolean;
  /** Which detected shell this tab was opened with. Undefined means the
   *  default one — the shell `+` gives you, which is what almost every tab
   *  is. It lives on the TAB rather than on the session because the view
   *  creates the pty itself, at the size it measured. */
  profileId?: string;
}

interface ViewControls {
  refit(): void;
  focus(): void;
  /** Last ~lines of visible terminal output (trailing blanks trimmed). */
  tail(lines?: number): string;
  /** The last completed command's output (and, when the shell marks prompt
   *  ends, the command line itself) — from OSC 133 shell-integration marks.
   *  Null when no command has completed or the marks scrolled out. */
  lastCommand(): string | null;
  /** What the reader has dragged over, or ''. Outranks the two above when the
   *  answer is framed — see `terminalChatSource`. */
  selection(): string;
  /** Drop it once it has been sent, so the guide goes with it. */
  clearSelection(): void;
}

/** The fallback's frame: a question, then the output it is about. A
 *  selection needs none of this — the reader supplies the question. */
const TERMINAL_EXPLAIN = (body: string): string =>
  `${t('terminal.explainPrompt')}

\`\`\`
${body}
\`\`\`
`;

let nextTabKey = 1;
const freshTab = (profileId?: string): Tab => ({
  key: `t${nextTabKey++}`,
  sessionId: null,
  dead: false,
  profileId,
});

export function TerminalPanel() {
  const open = useTerminal((s) => s.open);
  const height = useTerminal((s) => s.height);
  const full = useTerminal((s) => s.full);
  const setOpen = useTerminal((s) => s.setOpen);
  const setHeight = useTerminal((s) => s.setHeight);
  const setFull = useTerminal((s) => s.setFull);
  const workspaceRoot = useChat((s) => s.workspaceRoot);
  /** Bumped when the conversation is replaced — New Agent, or picking a
   *  project's chat. A full-screen terminal is about the work in front of you;
   *  starting different work puts the composer back (user call 2026-09-13). */
  const contextEpoch = useChat((s) => s.contextEpoch);
  const panelRef = useRef<HTMLDivElement>(null);

  const [started, setStarted] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  /** Right-click menu over a session row: which tab, and where it opened. */
  const [menu, setMenu] = useState<{ key: string; x: number; y: number } | null>(null);
  /**
   * The shells this machine actually has.
   *
   * The main process has always detected them — Git Bash, cmd, PowerShell,
   * pwsh, every WSL distro, `$SHELL` — persisted user-made ones, and honoured
   * `create({ profileId })` all the way down to the pty. Nothing in the
   * renderer had ever asked for the list, so the whole thing was unreachable:
   * you got the default shell and no way to say otherwise. On Windows that
   * matters more than anywhere, because the default is Git Bash and half the
   * commands a person wants to paste are PowerShell's.
   */
  const [profiles, setProfiles] = useState<TerminalProfile[]>([]);
  /** Anchor for the shell picker, or null while it is closed. */
  const [shellMenu, setShellMenu] = useState<{ x: number; y: number } | null>(null);
  /** True while the resize handle is being dragged. Refits are suppressed for
   *  the duration: resizing the pty on every pointer move makes a running TUI
   *  reflow dozens of times, littering scrollback with stale frames. One refit
   *  fires on release. */
  const draggingRef = useRef(false);
  /** The active view registers its focus/refit/tail hooks here. */
  const activeViewRef = useRef<ViewControls | null>(null);
  /** The active tab, for callbacks that run a frame or more after render —
   *  `vlm-terminal-type` opens the panel first and the session does not exist
   *  until the view has mounted. */
  const activeTabRef = useRef<Tab | null>(null);
  const setDraft = useChat((s) => s.setDraft);
  const tt = useT();

  // Lazy: only spin up shells once the panel is first opened.
  useEffect(() => {
    if (open) setStarted(true);
  }, [open]);

  // A session main started on the user's behalf — `gh auth login` prints a
  // one-time code, and a code written into a shell nobody is looking at is a
  // hang. Adopting it opens the dock on that session rather than starting a
  // second shell beside it.
  useEffect(() => {
    const adopt = (e: Event): void => {
      const sessionId = (e as CustomEvent<{ sessionId?: string }>).detail?.sessionId;
      if (!sessionId) return;
      setStarted(true);
      useTerminal.getState().setOpen(true);
      setTabs((prev) => {
        const already = prev.find((t) => t.sessionId === sessionId);
        if (already) {
          setActiveKey(already.key);
          return prev;
        }
        const tab: Tab = { key: `t${nextTabKey++}`, sessionId, dead: false };
        setActiveKey(tab.key);
        return [...prev, tab];
      });
    };
    window.addEventListener('vlm:terminal-adopt', adopt);
    return () => window.removeEventListener('vlm:terminal-adopt', adopt);
  }, []);

  // Populate tabs on first start / workspace change: reattach every surviving
  // user session (renderer reload path), else open one fresh tab.
  useEffect(() => {
    if (!started) return;
    let cancelled = false;
    void window.api.terminal.list().then((sessions) => {
      if (cancelled) return;
      // The rail's embedded terminal owns its session — adopting it here
      // would attach the same PTY to two xterms and split the output.
      const railId = getRailTerminalSessionId();
      const user = sessions.filter((s) => !s.agent && s.id !== railId);
      const initial: Tab[] =
        user.length > 0
          ? user.map((s) => ({ key: `t${nextTabKey++}`, sessionId: s.id, dead: false }))
          : [freshTab()];
      setTabs(initial);
      setActiveKey(initial[initial.length - 1]!.key);
    });
    return () => {
      cancelled = true;
    };
  }, [started, workspaceRoot]);

  // Workspace change teardown: dispose every session (they belong to the old
  // cwd). A plain unmount-by-reload never runs this effect's cleanup, which is
  // exactly what keeps shells alive across reloads.
  const tabsRef = useRef<Tab[]>(tabs);
  tabsRef.current = tabs;
  useEffect(() => {
    return () => {
      for (const t of tabsRef.current) {
        if (t.sessionId) void window.api.terminal.dispose(t.sessionId);
      }
    };
  }, [workspaceRoot]);

  const activeTab = tabs.find((t) => t.key === activeKey) ?? null;
  activeTabRef.current = activeTab;

  // What each shell IS, by session id. Main names them (`TerminalSessionMeta
  // .title`); the panel never asked, which is why the tabs could only count.
  // One list() per tab-set change, not per render.
  const [titles, setTitles] = useState<Record<string, string>>({});
  const sessionIds = tabs.map((t) => t.sessionId).filter(Boolean).join(',');
  useEffect(() => {
    if (!started || !sessionIds) return;
    let cancelled = false;
    void window.api.terminal
      .list()
      .then((sessions) => {
        if (cancelled) return;
        setTitles(Object.fromEntries(sessions.map((s) => [s.id, s.title])));
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [started, sessionIds]);

  // The folder the shell is in, for the header. The full path belongs in the
  // prompt, not in the chrome above it.
  const cwdLabel = workspaceRoot
    ? workspaceRoot.split(/[\\/]/).filter(Boolean).pop() ?? null
    : null;

  const addTab = useCallback((profileId?: string): void => {
    const t = freshTab(profileId);
    setTabs((prev) => [...prev, t]);
    setActiveKey(t.key);
  }, []);

  const closeTab = useCallback(
    (key: string): void => {
      setTabs((prev) => {
        const tab = prev.find((t) => t.key === key);
        if (tab?.sessionId) void window.api.terminal.dispose(tab.sessionId);
        const next = prev.filter((t) => t.key !== key);
        setActiveKey((cur) => {
          if (cur !== key) return cur;
          const idx = prev.findIndex((t) => t.key === key);
          const neighbour = next[Math.max(0, idx - 1)];
          return neighbour ? neighbour.key : null;
        });
        if (next.length === 0) setOpen(false);
        return next;
      });
    },
    [setOpen]
  );

  // Reopening the panel after the last tab was closed needs a fresh tab.
  useEffect(() => {
    if (open && started && tabs.length === 0) {
      const t = freshTab();
      setTabs([t]);
      setActiveKey(t.key);
    }
  }, [open, started, tabs.length]);

  // Lift the last command / tail into the composer, framed as a question.
  // Shared by the header button and the Terminal menu's "Send to chat".
  const sendToChat = useCallback((): void => {
    const view = activeViewRef.current;
    const picked = terminalChatSource(
      view?.selection() ?? '',
      view?.lastCommand() ?? null,
      view?.tail(60) ?? ''
    );
    if (!picked) {
      toast.info(t('terminal.empty'));
      return;
    }
    if (picked.fromSelection) {
      // Their choice, appended to whatever they were already typing — the
      // lead sentence the fallback carries would be words they did not ask
      // for, sitting in front of words they did.
      window.dispatchEvent(
        new CustomEvent('vlm:fill-chat-input', { detail: { text: picked.text } })
      );
      view?.clearSelection();
    } else {
      const capped = picked.text.length > 6000 ? picked.text.slice(-6000) : picked.text;
      setDraft(TERMINAL_EXPLAIN(capped));
    }
    toast.info(t('terminal.sentToChat'));
  }, [setDraft]);

  const clearActive = useCallback((): void => {
    window.dispatchEvent(new CustomEvent('vlm-terminal-clear', { detail: activeKey }));
  }, [activeKey]);

  // The ask bar belongs to the ACTIVE tab: switching shells while it is open
  // would leave it pointed at a session the user is no longer looking at, and
  // its answer types into a prompt line. Closing on a switch is cheaper than
  // rebinding, and the button is right there.
  const [askOpen, setAskOpen] = useState(false);
  /**
   * Set when the last command exited non-zero, cleared when the next one
   * starts or succeeds.
   *
   * A failure is the only moment `explain` is worth offering, and OSC 133
   * says exactly when that is — so the affordance appears there instead of
   * sitting in the toolbar being wrong most of the time. Same rule as the
   * Changes panel's Pull, which appears only when there is something to pull.
   */
  const [failOpen, setFailOpen] = useState(false);
  useEffect(() => {
    setAskOpen(false);
    setFailOpen(false);
  }, [activeKey]);

  /**
   * The last few command lines, for a follow-up request.
   *
   * OSC 133 marks give us the previous command only — a shell without shell
   * integration gives us nothing, and `suggest` treats an empty history as
   * absent rather than as "no commands were run".
   */
  const askHistory = useCallback((): string[] => {
    const last = activeViewRef.current?.lastCommand();
    return last ? [last.split('\n')[0] ?? last] : [];
  }, []);

  // The Terminal menu drives the panel through window events so it needs no
  // ref into this component's internals.
  useEffect(() => {
    const onNew = (): void => {
      setOpen(true);
      addTab();
    };
    const onSend = (): void => {
      setOpen(true);
      // Defer so the panel is mounted/focused before we read the buffer.
      requestAnimationFrame(() => sendToChat());
    };
    const onClear = (): void => clearActive();
    const onAsk = (): void => {
      setOpen(true);
      setAskOpen(true);
    };
    /**
     * Type a command onto the prompt line from somewhere else in the app.
     *
     * The same primitive the ask bar uses: written with no carriage return, so
     * it lands where a typed one would, editable, and Enter stays the user's.
     * An install command another surface suggests is exactly the shape that
     * must not run itself.
     *
     * Deferred a frame because a panel that was closed has no session yet —
     * `setOpen` mounts the view, the view creates the pty, and only then is
     * there something to write to.
     */
    const onType = (e: Event): void => {
      const text = (e as CustomEvent<{ text?: string }>).detail?.text;
      if (!text) return;
      setOpen(true);
      const write = (attemptsLeft: number): void => {
        const id = activeTabRef.current?.sessionId;
        if (id) {
          void window.api.terminal.write(id, text);
          activeViewRef.current?.focus();
          return;
        }
        if (attemptsLeft > 0) requestAnimationFrame(() => write(attemptsLeft - 1));
      };
      requestAnimationFrame(() => write(TYPE_SESSION_FRAMES));
    };
    window.addEventListener('vlm-terminal-new', onNew);
    window.addEventListener('vlm-terminal-send-to-chat', onSend);
    window.addEventListener('vlm-terminal-clear-active', onClear);
    window.addEventListener('vlm-terminal-ask', onAsk);
    window.addEventListener('vlm-terminal-type', onType);
    return () => {
      window.removeEventListener('vlm-terminal-new', onNew);
      window.removeEventListener('vlm-terminal-send-to-chat', onSend);
      window.removeEventListener('vlm-terminal-clear-active', onClear);
      window.removeEventListener('vlm-terminal-ask', onAsk);
      window.removeEventListener('vlm-terminal-type', onType);
    };
  }, [addTab, setOpen, sendToChat, clearActive]);

  // Restart = replace the tab with a fresh KEY: React remounts the view, so
  // the whole xterm + session lifecycle restarts cleanly (no partial-state
  // reuse, no effect-dependency dance).
  const restartTab = useCallback((key: string): void => {
    setTabs((prev) =>
      prev.map((t) => {
        if (t.key !== key) return t;
        if (t.sessionId) void window.api.terminal.dispose(t.sessionId);
        const fresh = freshTab();
        setActiveKey(fresh.key);
        return fresh;
      })
    );
  }, []);

  // Re-fit + focus the active view when the panel opens, resizes, switches tab
  // or takes over the column.
  //
  // `full` belongs in these dependencies: entering full-screen does not change
  // `height` — the panel drops its inline height and grows through `inset: 0` —
  // so without it nothing re-measured, and the shell went on believing the row
  // count it had before. A full-screen program then drew its input line at a
  // row below the visible box (user screenshot 2026-09-13: the prompt sitting
  // under the taskbar, and dragging the handle fixing it, because dragging was
  // the only path that called refit).
  useEffect(() => {
    if (!open || draggingRef.current) return;
    const raf = requestAnimationFrame(() => {
      activeViewRef.current?.refit();
      activeViewRef.current?.focus();
    });
    return () => cancelAnimationFrame(raf);
  }, [open, height, activeKey, full]);

  // And again when the height animation ENDS.
  //
  // The panel animates its height over 200ms; the effect above measures one
  // frame in, when the box is a fraction of the way there. The ResizeObserver
  // inside the view follows the animation, but the last frame of a CSS
  // transition and the observer's last callback are not guaranteed to be the
  // same box — this is the one event that fires when the box has settled.
  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    const onEnd = (e: TransitionEvent): void => {
      if (e.propertyName !== 'height' || e.target !== panel) return;
      activeViewRef.current?.refit();
    };
    panel.addEventListener('transitionend', onEnd);
    return () => panel.removeEventListener('transitionend', onEnd);
  }, []);

  // The interface can be scaled (Appearance → Font Size), which changes every
  // measurement the terminal took. webFrame.setZoomFactor does not fire resize.
  useEffect(() => {
    const onZoom = (): void => {
      requestAnimationFrame(() => activeViewRef.current?.refit());
    };
    window.addEventListener('vlm-zoom-changed', onZoom);
    return () => window.removeEventListener('vlm-zoom-changed', onZoom);
  }, []);

  /**
   * Drag the top edge to resize.
   *
   * Two things made this trail the cursor badly enough to read as stutter
   * (user report 2026-09-13). The panel carries `transition: height 200ms`,
   * so every pointermove started a NEW animation toward the new height and
   * the edge was permanently chasing the mouse — `is-dragging` turns the
   * transition off for the duration and back on for the toggle, which is what
   * it was written for. And each move wrote straight to the store, so a
   * 120 Hz mouse re-rendered the panel 120 times a second; the writes are
   * coalesced to one per frame now.
   */
  const onHandlePointerDown = useCallback(
    (e: React.PointerEvent): void => {
      e.preventDefault();
      draggingRef.current = true;
      setDragging(true);
      const startY = e.clientY;
      // Dragging out of full starts from the height it covers, not from the
      // stored one — otherwise the panel jumps the moment the pointer moves.
      const column = panelRef.current?.parentElement?.clientHeight ?? window.innerHeight;
      const wasFull = useTerminal.getState().full;
      const startH = wasFull ? column : useTerminal.getState().height;
      const fullAt = Math.round(column * FULL_THRESHOLD);
      const prevCursor = document.body.style.cursor;
      document.body.style.cursor = 'row-resize';
      document.body.style.userSelect = 'none';

      let pending: number | null = null;
      let frame = 0;
      const flush = (): void => {
        frame = 0;
        if (pending === null) return;
        // Past the threshold the panel takes the whole column and the stored
        // height is left where it was, so leaving full restores the size the
        // user had chosen rather than a near-full one.
        if (pending >= fullAt) {
          setFull(true);
        } else {
          setFull(false);
          setHeight(pending);
        }
      };
      const onMove = (ev: PointerEvent): void => {
        pending = Math.min(column, Math.max(80, startH + (startY - ev.clientY)));
        if (!frame) frame = requestAnimationFrame(flush);
      };
      const onUp = (): void => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        if (frame) cancelAnimationFrame(frame);
        flush();
        document.body.style.cursor = prevCursor;
        document.body.style.userSelect = '';
        draggingRef.current = false;
        setDragging(false);
        activeViewRef.current?.refit();
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    },
    [setHeight, setFull]
  );

  /** Double-click on the handle cycles compact → half → tall so a TUI can be
   *  given a full-height view in one gesture instead of a drag. */
  const onHandleDoubleClick = useCallback((): void => {
    if (useTerminal.getState().full) {
      setFull(false);
      return;
    }
    const column = panelRef.current?.parentElement?.clientHeight ?? window.innerHeight;
    const presets = [0.32, 0.55, 0.78].map((r) => Math.round(column * r));
    const current = useTerminal.getState().height;
    const next = presets.find((p) => p > current + 8) ?? presets[0]!;
    setHeight(next);
  }, [setHeight, setFull]);

  // Starting different work puts the composer back. Both triggers are real
  // context changes: a workspace bind, and the conversation being replaced —
  // which is what New Agent and picking a project's chat both do.
  useEffect(() => {
    setFull(false);
  }, [workspaceRoot, contextEpoch, setFull]);

  // Detected once, not per open: the set of shells on a machine does not
  // change while the app runs, and a failed probe must not take the panel
  // down with it.
  useEffect(() => {
    if (!started) return;
    let cancelled = false;
    void window.api.terminal
      .listProfiles()
      .then((list) => {
        if (!cancelled) setProfiles(list);
      })
      .catch(() => {
        /* no picker rather than a broken panel */
      });
    return () => {
      cancelled = true;
    };
  }, [started]);

  const isFull = open && full;

  return (
    <div
      ref={panelRef}
      className={cn(
        'vlm-terminal-panel',
        open ? 'is-open' : 'is-collapsed',
        isFull && 'is-full',
        dragging && 'is-dragging',
        activeTab?.dead && 'is-dead'
      )}
      // Full covers the column through `inset: 0`; an inline height would
      // win over `bottom` and leave the panel short of the floor.
      style={isFull ? undefined : { height: open ? height : 0 }}
    >
      {open ? (
        <>
          <div
            className="vlm-terminal-resize-handle"
            onPointerDown={onHandlePointerDown}
            onDoubleClick={onHandleDoubleClick}
            role="separator"
            aria-orientation="horizontal"
            title={tt('terminal.resizeHandle')}
          />
          {/* One quiet row: where the shell is on the left, what you can do to
              it on the right. The numbered tab pills that used to sit here
              moved into the session column beside the terminal, which is where
              an editor puts them and where a name fits. */}
          <div className="vlm-terminal-header">
            <span className="vlm-term-where">
              <SquareTerminal size={12} strokeWidth={1.75} aria-hidden />
              {activeTab?.dead ? tt('terminal.exited') : (cwdLabel ?? tt('terminal.title'))}
            </span>
            <span className="flex-1" />
            <div className="vlm-terminal-header-actions">
              {/* First: it is the only action here that writes INTO the shell,
                  and the only one that answers a question the terminal cannot. */}
              <button
                type="button"
                className="vlm-terminal-icon-btn"
                title={tt('terminal.ask')}
                aria-pressed={askOpen}
                onClick={() => setAskOpen((v) => !v)}
              >
                <WandSparkles size={13} strokeWidth={1.75} />
              </button>
              <button
                type="button"
                className="vlm-terminal-icon-btn"
                title={tt('terminal.sendToChat')}
                onClick={sendToChat}
              >
                <MessageSquareShare size={13} strokeWidth={1.75} />
              </button>
              {activeTab?.dead && (
                <button
                  type="button"
                  className="vlm-terminal-icon-btn"
                  title={tt('terminal.restart')}
                  onClick={() => activeTab && restartTab(activeTab.key)}
                >
                  <RotateCw size={13} strokeWidth={1.75} />
                </button>
              )}
              <button
                type="button"
                className="vlm-terminal-icon-btn"
                title={tt('terminal.clear')}
                onClick={() =>
                  window.dispatchEvent(
                    new CustomEvent('vlm-terminal-clear', { detail: activeTab?.key })
                  )
                }
              >
                <Eraser size={13} strokeWidth={1.75} />
              </button>
              <button
                type="button"
                className="vlm-terminal-icon-btn"
                title={tt('terminal.newTab')}
                onClick={() => addTab()}
              >
                <Plus size={13} strokeWidth={1.75} />
              </button>
              {/* Only when there is a choice. On a machine with one detected
                  shell there is nothing to pick and no chrome appears. */}
              {profiles.length > 1 && (
                <button
                  type="button"
                  className="vlm-terminal-icon-btn vlm-terminal-shell-caret"
                  title={tt('terminal.chooseShell')}
                  aria-haspopup="menu"
                  aria-expanded={shellMenu !== null}
                  onClick={(e) => {
                    const r = e.currentTarget.getBoundingClientRect();
                    setShellMenu({ x: r.left, y: r.bottom + 4 });
                  }}
                >
                  <ChevronDown size={12} strokeWidth={2} />
                </button>
              )}
              <span className="vlm-term-actions-divider" aria-hidden />
              <button
                type="button"
                className="vlm-terminal-icon-btn"
                title={isFull ? tt('terminal.restoreSize') : tt('terminal.maximize')}
                aria-pressed={isFull}
                onClick={() => setFull(!isFull)}
              >
                {isFull ? (
                  <Minimize2 size={13} strokeWidth={1.75} />
                ) : (
                  <Maximize2 size={13} strokeWidth={1.75} />
                )}
              </button>
              <button
                type="button"
                className="vlm-terminal-icon-btn"
                title={tt('terminal.hide')}
                onClick={() => setOpen(false)}
              >
                <ChevronDown size={14} strokeWidth={1.75} />
              </button>
            </div>
          </div>
        </>
      ) : null}
      {/* The padding lives on the frame, NOT on the host: FitAddon measures the
          host's computed width, which under border-box includes padding — padding
          on the host itself makes fit() overestimate by ~2 columns and the right
          edge clips behind overflow:hidden. */}
      {open && failOpen && (
        <TerminalFailBar
          read={() => activeViewRef.current?.lastCommand() ?? null}
          cwd={workspaceRoot ?? undefined}
          onClose={() => setFailOpen(false)}
        />
      )}
      {open && askOpen && (
        <TerminalAskBar
          sessionId={activeTab?.sessionId ?? null}
          cwd={workspaceRoot ?? undefined}
          history={askHistory()}
          onClose={() => setAskOpen(false)}
        />
      )}
      <div className="vlm-term-body" style={{ display: open ? 'flex' : 'none' }}>
        <div className="vlm-terminal-host-frame">
          {started &&
            tabs.map((t) => (
              <TerminalView
                key={t.key}
                tabKey={t.key}
                sessionId={t.sessionId}
                active={t.key === activeKey && open}
                cwd={workspaceRoot ?? undefined}
                profileId={t.profileId}
                controlsRef={t.key === activeKey ? activeViewRef : null}
                onSession={(id) =>
                  setTabs((prev) =>
                    prev.map((x) => (x.key === t.key ? { ...x, sessionId: id } : x))
                  )
                }
                onDead={() =>
                  setTabs((prev) =>
                    prev.map((x) => (x.key === t.key ? { ...x, dead: true } : x))
                  )
                }
                // Only the tab in front reports: a background tab's failure
                // would open a strip over a terminal nobody is looking at,
                // about a command nobody ran here.
                onCommandExit={
                  t.key === activeKey ? (code) => setFailOpen(code !== 0) : undefined
                }
                onCommandStart={t.key === activeKey ? () => setFailOpen(false) : undefined}
              />
            ))}
        </div>

        {/* The sessions, beside the terminal rather than above it. A shell has
            a NAME — the numbered pills said "1 2 3" about three identical
            things, which is the one question a label should not leave open.
            Shown even for ONE session (user call): the column is where you go
            to add or switch, and a control that appears only once you already
            have two of something cannot be how you get the second. */}
        {tabs.length > 0 && (
          <aside className="vlm-term-sessions" role="tablist" aria-label={tt('terminal.title')}>
            {tabs.map((tab, i) => (
              <div
                key={tab.key}
                role="tab"
                aria-selected={tab.key === activeKey}
                className={cn(
                  'vlm-term-session',
                  tab.key === activeKey && 'is-active',
                  tab.dead && 'is-dead'
                )}
                onClick={() => setActiveKey(tab.key)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setActiveKey(tab.key);
                  setMenu({ key: tab.key, x: e.clientX, y: e.clientY });
                }}
                title={tab.sessionId ? (titles[tab.sessionId] ?? '') : ''}
              >
                <SquareTerminal size={12} strokeWidth={1.75} className="shrink-0" aria-hidden />
                <span className="vlm-term-session-name">
                  {(tab.sessionId && titles[tab.sessionId]) || `${tt('terminal.title')} ${i + 1}`}
                </span>
                {tab.dead && (
                  <TriangleAlert size={11} strokeWidth={2} className="shrink-0" aria-hidden />
                )}
                <button
                  type="button"
                  className="vlm-term-session-close"
                  title={tt('terminal.closeTab')}
                  onClick={(e) => {
                    e.stopPropagation();
                    closeTab(tab.key);
                  }}
                >
                  <X size={10} strokeWidth={2} />
                </button>
              </div>
            ))}
          </aside>
        )}
      </div>
      {shellMenu && (
        <ChatRowMenu
          x={shellMenu.x}
          y={shellMenu.y}
          onClose={() => setShellMenu(null)}
          items={profiles.map((p) => ({
            icon: SquareTerminal,
            label: p.name,
            onClick: () => addTab(p.id),
          }))}
        />
      )}
      {menu && tabs.some((t) => t.key === menu.key) && (
        <ChatRowMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          items={[
            { icon: Plus, label: tt('terminal.newTab'), onClick: () => addTab() },
            { icon: RotateCw, label: tt('terminal.restart'), onClick: () => restartTab(menu.key) },
            { icon: MessageSquareShare, label: tt('terminal.sendToChat'), onClick: sendToChat },
            {
              icon: Eraser,
              label: tt('terminal.clear'),
              onClick: () =>
                window.dispatchEvent(new CustomEvent('vlm-terminal-clear', { detail: menu.key })),
            },
            'separator',
            {
              icon: Minus,
              label: tt('terminal.closeOthers'),
              onClick: () => {
                for (const t of tabs) if (t.key !== menu.key) closeTab(t.key);
              },
            },
            { icon: X, label: tt('terminal.closeTab'), onClick: () => closeTab(menu.key), danger: true },
          ]}
        />
      )}
    </div>
  );
}

interface TerminalViewProps {
  tabKey: string;
  /** Existing session to reattach, or null to create a fresh shell at the
   *  fitted size once xterm has measured itself. */
  sessionId: string | null;
  active: boolean;
  cwd?: string;
  /** Which detected shell to launch. Undefined is the machine default, which
   *  is what the rail's embedded terminal and every ordinary tab want. */
  profileId?: string;
  controlsRef: React.MutableRefObject<ViewControls | null> | null;
  /** A command finished. `code` is 0 for success; see the OSC handler for
   *  what each shell can actually report. Only the ACTIVE view is heard. */
  onCommandExit?: (code: number) => void;
  /** A command started — whatever the last one's outcome was, it is history. */
  onCommandStart?: () => void;
  onSession: (id: string) => void;
  onDead: () => void;
}

/** Exported for the rail's embedded terminal — same wiring, dedicated session. */
export function TerminalView({ tabKey, sessionId, active, cwd, profileId, controlsRef, onSession, onDead, onCommandExit, onCommandStart }: TerminalViewProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  /** The GPU renderer, kept so its glyph atlas can be thrown away on demand. */
  const webglRef = useRef<{ clearTextureAtlas(): void } | null>(null);
  const sessionIdRef = useRef<string | null>(null);
  /** Last completed command's OSC 133 boundary markers (start = C, or B when
   *  the shell only marks prompt ends; end = D). Markers track scrollback. */
  const lastCommandRef = useRef<{ start: { line: number; isDisposed: boolean }; end: { line: number; isDisposed: boolean } } | null>(null);
  // The OSC handler is registered once, on mount; a prop read inside it would
  // be the one this component had on its first render forever.
  const onCommandExitRef = useRef(onCommandExit);
  const onCommandStartRef = useRef(onCommandStart);
  onCommandExitRef.current = onCommandExit;
  onCommandStartRef.current = onCommandStart;
  // The mount-once effect must not re-run when the parent back-fills
  // sessionId after onSession — capture the initial value only. A restart
  // remounts the whole component (fresh tab key), so this never goes stale.
  const initialSessionIdRef = useRef(sessionId);
  /** The last geometry sent to the pty, so an unchanged refit sends nothing. */
  const lastSizeRef = useRef<{ cols: number; rows: number } | null>(null);
  /** What the reader has dragged over. Drives the guide below — the terminal
   *  already copies a selection on right-click, and until this existed that
   *  clipboard round trip was the only way to ask a question about it. */
  const [selection, setSelection] = useState('');

  /**
   * Repaint every row, once, on the next frame.
   *
   * The WebGL renderer paints only the rows it believes are dirty. A scroll or
   * a resize moves the rows under a canvas it does not fully clear, so the
   * left-hand columns kept fragments of lines that had already scrolled away —
   * letters standing in the gutter beside the live text (user screenshot
   * 2026-09-13). A full refresh is what the addon does on a `clear`; asking
   * for it costs one frame and is coalesced, so a burst of output or a drag
   * asks for it once.
   */
  const repaintRaf = useRef<number | null>(null);
  const repaintAll = useCallback((): void => {
    if (repaintRaf.current !== null) return;
    repaintRaf.current = requestAnimationFrame(() => {
      repaintRaf.current = null;
      const term = termRef.current;
      if (term) term.refresh(0, term.rows - 1);
    });
  }, []);

  const refit = useCallback((): void => {
    const term = termRef.current;
    const fit = fitRef.current;
    if (!term || !fit || !hostRef.current || hostRef.current.clientWidth === 0) return;
    try {
      fit.fit();
    } catch {
      /* host not laid out yet */
    }
    repaintAll();
    // Only when the geometry really moved. Main guards this too, but a
    // ResizeObserver can fire dozens of times during one drag and each of
    // these is an IPC round-trip.
    const last = lastSizeRef.current;
    if (last && last.cols === term.cols && last.rows === term.rows) return;
    // The grid changed, so the glyph atlas was built for the old cell box.
    // On a fractionally-scaled display (125% is the Windows default on a
    // laptop) the new cell lands between device pixels and the old atlas
    // leaves a sliver of the previous glyph at the left edge — read as a
    // stray character in the gutter (user reports, twice). Throwing the atlas
    // away costs a re-raster of the glyphs actually on screen.
    webglRef.current?.clearTextureAtlas();
    lastSizeRef.current = { cols: term.cols, rows: term.rows };
    if (sessionIdRef.current) {
      void window.api.terminal.resize(sessionIdRef.current, term.cols, term.rows);
    }
  }, [repaintAll]);

  // Coming back to this tab. While it was display:none the canvas had no box,
  // and the GPU renderer keeps nothing for a box it could not draw into. The
  // panel's refit on tab switch finds the grid unchanged, so it neither
  // resizes nor rebuilds the atlas, and refresh() alone redraws from a
  // texture that no longer matches — a blank pane with a stray block in the
  // corner until the first selection forces a real render (user screenshots
  // 2026-09-13). Throw the atlas away and repaint once the box exists again.
  useEffect(() => {
    if (!active) return;
    const raf = requestAnimationFrame(() => {
      webglRef.current?.clearTextureAtlas();
      repaintAll();
    });
    return () => cancelAnimationFrame(raf);
  }, [active, repaintAll]);

  // Expose refit/focus/tail to the panel while this view is the active tab.
  useEffect(() => {
    if (!controlsRef) return;
    controlsRef.current = {
      refit,
      focus: () => termRef.current?.focus(),
      selection: () => termRef.current?.getSelection() ?? '',
      clearSelection: () => termRef.current?.clearSelection(),
      tail: (lines = 60) => {
        const term = termRef.current;
        if (!term) return '';
        const buf = term.buffer.active;
        const total = buf.length;
        const out: string[] = [];
        for (let i = Math.max(0, total - lines); i < total; i++) {
          const line = buf.getLine(i);
          if (line) out.push(line.translateToString(true));
        }
        return out.join('\n').replace(/\n+$/, '');
      },
      lastCommand: () => {
        const term = termRef.current;
        const lc = lastCommandRef.current;
        if (!term || !lc || lc.start.isDisposed || lc.end.isDisposed) return null;
        const from = lc.start.line;
        const to = lc.end.line; // D fires where the NEXT prompt prints — exclusive.
        if (to <= from) return null;
        const buf = term.buffer.active;
        const out: string[] = [];
        for (let i = from; i < to; i++) {
          const line = buf.getLine(i);
          if (line) out.push(line.translateToString(true));
        }
        const text = out.join('\n').replace(/\n+$/, '');
        return text.trim() ? text : null;
      },
    };
    return () => {
      if (controlsRef.current?.refit === refit) controlsRef.current = null;
    };
  }, [controlsRef, refit]);

  useEffect(() => {
    if (!hostRef.current) return;
    let disposed = false;
    let cleanup: (() => void) | null = null;

    void (async () => {
      // Pull in xterm (heavy, terminal-only) and wait for the mono webfont in
      // parallel. The font must be loaded BEFORE constructing the terminal:
      // xterm measures its cell size at open(), and a fallback-font
      // measurement makes fit() compute a column count that disagrees with
      // what Geist Mono actually paints — a full-screen TUI (Claude Code,
      // vim) then draws past the visible right edge.
      const [xtermMod, fitMod, unicodeMod, webglMod, webLinksMod] = await Promise.all([
        import('@xterm/xterm'),
        import('@xterm/addon-fit'),
        import('@xterm/addon-unicode11'),
        import('@xterm/addon-webgl'),
        import('@xterm/addon-web-links'),
        document.fonts.load('12.5px "Geist Mono Variable"').catch(() => []),
      ]);
      const { Terminal } = xtermMod;
      const { FitAddon } = fitMod;
      const { Unicode11Addon } = unicodeMod;
      const { WebglAddon } = webglMod;
      const { WebLinksAddon } = webLinksMod;
      if (disposed || !hostRef.current) return;

      const term = new Terminal({
        fontFamily: '"Geist Mono Variable", ui-monospace, monospace',
        fontSize: 12.5,
        // Tight-ish: every 0.05 here costs a row of TUI real estate. Box
        // seams at low line heights are handled by the WebGL customGlyphs
        // renderer, not by padding the line.
        lineHeight: 1.25,
        cursorStyle: 'block',
        cursorBlink: true,
        // NOT convertEol. It was here for the child_process shim, which has no
        // PTY and so never maps \n → \r\n (ONLCR) — but it applied to every
        // session, and "harmless under a real PTY" was wrong. A full-screen TUI
        // emits a bare \n deliberately: move down, KEEP the column. Rewriting it
        // to \r\n moves down AND returns to column 0, so the app redraws over
        // text already on the line — a pasted line appearing twice, and a prompt
        // pinned to the bottom of the screen (user reports 2026-09-13, both from
        // running a TUI inside this terminal). The shim normalises its own
        // output in main now, where the missing ONLCR actually is.
        convertEol: false,
        theme: { ...INK_GILT_THEME },
        scrollback: 5000,
        allowProposedApi: true,
        // Only honoured by the GPU renderer: box-drawing and block-element
        // glyphs get drawn as exact cell-sized rectangles instead of font
        // glyphs, so TUI borders and logos tile seamlessly.
        customGlyphs: true,
      });
      const fit = new FitAddon();
      term.loadAddon(fit);
      // Modern TUIs (Claude Code and other ink apps) size emoji and
      // ambiguous-width glyphs with Unicode ≥11 tables; xterm defaults to
      // version 6. The width disagreement makes their aligned rows wrap or
      // clip mid-box, so switch xterm to the same tables.
      term.loadAddon(new Unicode11Addon());
      term.unicode.activeVersion = '11';
      // Clickable URLs. window.open is intercepted by main's hardened
      // setWindowOpenHandler, which routes vetted schemes to shell.openExternal
      // and denies the popup — no in-app navigation can result.
      term.loadAddon(new WebLinksAddon((_event, uri) => window.open(uri)));
      // OSC 133 shell-integration marks (injected by main for bash/PowerShell,
      // or emitted natively by shells the user integrated themselves).
      //   A = prompt start · B = prompt end (command line) · C = output start
      //   D;<exit> = command finished
      // Markers pin the boundaries to buffer rows that track scrollback, so
      // "send to chat" can lift exactly the last command instead of a tail.
      let pendingStart: { line: number; isDisposed: boolean } | null = null;
      term.parser.registerOscHandler(133, (data) => {
        const kind = data.split(';')[0];
        if (kind === 'B' || kind === 'C') {
          // C (output start) beats B (prompt end): bash emits both orders of
          // magnitude apart; prefer the tighter boundary when it arrives.
          const marker = term.registerMarker(0);
          if (marker && (kind === 'C' || pendingStart === null || pendingStart.isDisposed)) {
            pendingStart = marker;
          }
          if (kind === 'C') onCommandStartRef.current?.();
        } else if (kind === 'D') {
          const end = term.registerMarker(0);
          const lifted = !!(pendingStart && end && !pendingStart.isDisposed);
          if (lifted && pendingStart && end) {
            lastCommandRef.current = { start: pendingStart, end };
          }
          pendingStart = null;
          // The exit code rides this payload and was thrown away: the split
          // took element 0 and stopped. It is what tells a failure from a
          // success, and the only thing the failure strip waits for.
          //
          // Reported only when the output could be lifted, so the strip never
          // offers an explanation it has nothing to explain from.
          const code = oscCommandExit(data);
          if (code !== null && lifted) onCommandExitRef.current?.(code);
        }
        return true;
      });
      // OSC 52 — a program in the terminal putting something on the clipboard.
      // xterm implements no handler for it, so a TUI that copies (Claude Code
      // prints "copied 23 chars to clipboard" and emits \e]52;c;<base64>) said
      // it had copied and the clipboard never changed.
      //
      // Writes only. The READ form (\e]52;c;?) asks the terminal to send the
      // clipboard back to the program, which would let anything that can print
      // — a log line, a file name, a remote host over ssh — read what the user
      // last copied. It is answered by doing nothing.
      const OSC52_MAX_CHARS = 1_000_000;
      term.parser.registerOscHandler(52, (data) => {
        const payload = data.slice(data.indexOf(';') + 1);
        if (payload === '?' || payload.length === 0) return true;
        if (payload.length > OSC52_MAX_CHARS) return true;
        try {
          const bytes = Uint8Array.from(atob(payload), (c) => c.charCodeAt(0));
          const text = new TextDecoder().decode(bytes);
          if (text) void window.api.clipboard.writeText(text);
        } catch {
          /* not valid base64 — the sequence is malformed, not our problem */
        }
        return true;
      });
      term.open(hostRef.current);
      // The DOM renderer paints box/block characters straight from the font:
      // with lineHeight > 1 every row leaves a horizontal seam, and any glyph
      // the webfont lacks falls back to a different-metric font — TUI borders
      // look dashed and block-art logos look shredded. The WebGL renderer +
      // customGlyphs draws these as full-cell primitives. Fall back to the DOM
      // renderer silently when a WebGL context isn't available.
      try {
        const webgl = new WebglAddon();
        // A lost context disposes the addon; forget it too, or the atlas
        // clear on the next tab switch runs against a dead renderer.
        webgl.onContextLoss(() => {
          webgl.dispose();
          webglRef.current = null;
        });
        term.loadAddon(webgl);
        webglRef.current = webgl;
      } catch {
        /* WebGL unavailable — DOM renderer stays. */
      }
      termRef.current = term;
      fitRef.current = fit;

      // Fit BEFORE spawning/attaching so the shell sees the real terminal
      // width. A full-screen TUI reads its column count at launch; spawning at
      // the 80-col default and resizing afterwards races that read.
      try { fit.fit(); } catch { /* host not laid out yet */ }

      const offOutput = window.api.terminal.onOutput((chunk) => {
        if (chunk.id === sessionIdRef.current) term.write(chunk.data);
      });
      const offExit = window.api.terminal.onExit((event) => {
        if (event.id !== sessionIdRef.current) return;
        term.write(
          `\r\n\x1b[2m[process exited${event.code != null ? ` — code ${event.code}` : ''}]\x1b[0m\r\n`
        );
        sessionIdRef.current = null;
        onDead();
      });
      // Scrolling is the other way rows move under the canvas — same residue,
      // same one-frame fix.
      const scrollSub = term.onScroll(() => repaintAll());
      const selSub = term.onSelectionChange(() => setSelection(term.getSelection()));

      const dataSub = term.onData((data) => {
        if (sessionIdRef.current) void window.api.terminal.write(sessionIdRef.current, data);
      });

      // Header "Clear" button routes through a window event so the panel
      // doesn't need a ref into every view.
      const onClear = (e: Event): void => {
        if ((e as CustomEvent).detail === tabKey) term.clear();
      };
      window.addEventListener('vlm-terminal-clear', onClear);

      // Select-to-copy + right-click paste (classic terminal ergonomics).
      const host = hostRef.current;
      const copySelection = (): boolean => {
        const sel = term.getSelection();
        if (sel.length === 0) return false;
        void window.api.clipboard.writeText(sel).then(() => toast.info(t('terminal.copied')));
        return true;
      };
      const onContextMenu = (e: MouseEvent): void => {
        e.preventDefault();
        // A selection under the cursor → copy it; otherwise paste the clipboard.
        if (copySelection()) return;
        void window.api.clipboard
          .readText()
          .then((text) => {
            // term.paste, NOT a raw write to the pty. Writing the clipboard
            // straight through skips bracketed paste: an app that has asked
            // for it (DECSET 2004 — Claude Code and every other ink TUI) gets
            // the characters as if they were TYPED, and its own
            // fast-input-is-a-paste heuristic then flushes the same block a
            // second time when its timer expires. Measured: one 23-char write
            // at 21:55:06.456, the text drawn at .460 and AGAIN at 07.175 —
            // the ~700ms gap the user saw as "the second copy arrives by
            // itself". paste() wraps it in \e[200~ … \e[201~ when the app
            // asked for it, converts newlines to \r, and emits through onData,
            // which is the same path Ctrl+V already took — which is why
            // Ctrl+V never doubled and only right-click did.
            if (text) term.paste(text);
          })
          .catch(() => {
            /* clipboard unavailable — no-op */
          });
      };
      // Bound ON the element, once.
      //
      // A leaked mount used to leave its handlers attached to this same host,
      // so a right-click ran two clipboard reads and wrote the text to the pty
      // twice — the second copy landing whenever the second promise resolved
      // (measured 441ms apart). Fixing the leak fixed one path to that; this
      // makes the second registration impossible regardless of how many mounts
      // ever reach here, because the element itself remembers.
      // The right button is ours, and the application must not see it.
      //
      // Every TUI asks for mouse tracking, and once it is on xterm reports
      // button 2 to the application as \e[<2;x;yM / \e[<2;x;ym. Claude Code
      // answers a right-click by pasting on its own: it reads the SYSTEM
      // clipboard through a spawned reader and inserts the result ~900ms
      // later. Measured in a bare pty (scratchpad paste-repro.mjs, 2026-09-13):
      // our bracketed paste drew at +72ms and the clipboard appeared a second
      // time at +900ms; the right-click reports alone, with nothing pasted by
      // us, still inserted the clipboard at +918ms. One click, two pastes —
      // the "second copy arrives by itself a second later" of every report.
      // Stopping the button in the capture phase means xterm's own listener,
      // on a descendant, never runs for it; contextmenu is a separate event
      // and still reaches onContextMenu, which carries the copy and the paste.
      const swallowRightButton = (e: MouseEvent): void => {
        if (e.button === 2) e.stopPropagation();
      };
      const BOUND = 'vlmTermBound';
      const alreadyBound = host?.dataset[BOUND] === '1';
      if (host && !alreadyBound) {
        host.dataset[BOUND] = '1';
        host.addEventListener('contextmenu', onContextMenu);
        host.addEventListener('mousedown', swallowRightButton, true);
        host.addEventListener('mouseup', swallowRightButton, true);
      }

      // Attach to the existing session (reload path) or create a fresh shell
      // at the just-fitted dimensions.
      const initial = initialSessionIdRef.current;
      const attachOrCreate = async (): Promise<void> => {
        if (initial) {
          const meta = await window.api.terminal.attach(initial, term.cols, term.rows);
          if (meta) {
            if (disposed) return;
            sessionIdRef.current = meta.id;
            if (meta.replay) term.write(meta.replay);
            return;
          }
          // Session died while we were away — fall through to a fresh shell.
        }
        // The title comes back from main, derived from the profile that
        // actually launched — the session column labels itself.
        const meta = await window.api.terminal.create({ cwd, cols: term.cols, rows: term.rows, profileId });
        if (disposed) {
          void window.api.terminal.dispose(meta.id);
          return;
        }
        sessionIdRef.current = meta.id;
        onSession(meta.id);
      };

      void attachOrCreate()
        .then(() => {
          if (disposed) return;
          requestAnimationFrame(() => {
            if (disposed) return;
            refit();
            termRef.current?.focus();
          });
          for (const delay of SETTLE_REFITS_MS) {
            window.setTimeout(() => {
              if (!disposed) refit();
            }, delay);
          }
          // Backstop for the pre-open font load: if load() resolved without a
          // match (family name drift, Font Loading API quirk), the ready
          // promise still lands after every face settles — re-fit so the
          // pty's cols match what's actually on screen.
          if (document.fonts?.ready) {
            void document.fonts.ready.then(() => { if (!disposed) refit(); });
          }
        })
        .catch(() => {
          if (disposed) return;
          term.write('\r\n\x1b[2m[could not start a shell — check your default shell]\x1b[0m\r\n');
          onDead();
        });

      // Keep the pty in sync with the host box (window resize, sidebar toggle,
      // tab activation flipping display:none → block).
      const ro = new ResizeObserver(() => {
        if (host && host.clientWidth > 0) refit();
      });
      if (host) ro.observe(host);

      // Moving the window to a monitor with a different scale changes the
      // device pixel ratio without changing the CSS box, so nothing above
      // fires and the atlas keeps rasterising for the old ratio. A media query
      // on the current ratio is the one event that reports it.
      let dprQuery: MediaQueryList | null = null;
      const onDpr = (): void => {
        webglRef.current?.clearTextureAtlas();
        repaintAll();
        watchDpr();
      };
      function watchDpr(): void {
        dprQuery?.removeEventListener('change', onDpr);
        dprQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
        dprQuery.addEventListener('change', onDpr);
      }
      watchDpr();

      cleanup = () => {
        offOutput();
        offExit();
        dataSub.dispose();
        selSub.dispose();
        scrollSub.dispose();
        dprQuery?.removeEventListener('change', onDpr);
        webglRef.current = null;
        if (repaintRaf.current !== null) cancelAnimationFrame(repaintRaf.current);
        window.removeEventListener('vlm-terminal-clear', onClear);
        if (host && !alreadyBound) {
          delete host.dataset[BOUND];
          host.removeEventListener('contextmenu', onContextMenu);
          host.removeEventListener('mousedown', swallowRightButton, true);
          host.removeEventListener('mouseup', swallowRightButton, true);
        }
        ro.disconnect();
        // The SESSION is not disposed here — tab close and workspace change
        // dispose it explicitly; a reload must leave the shell running.
        term.dispose();
        termRef.current = null;
        fitRef.current = null;
        sessionIdRef.current = null;
      };

      // The teardown above is assigned at the END of an async body, so there is
      // a window in which React has already run this effect's cleanup and
      // found nothing to call. Everything this run created — the listeners, the
      // subscriptions, the terminal itself — then stayed attached to the same
      // host and the same pty. Two right-click handlers meant two clipboard
      // reads and two writes, which is why one paste reached the shell twice,
      // the second copy arriving whenever the second promise happened to
      // resolve (measured: 441ms apart). If the window closed while we were
      // awaiting, clean up now.
      if (disposed) {
        cleanup();
        cleanup = null;
      }
    })();

    return () => {
      disposed = true;
      cleanup?.();
      cleanup = null;
    };
    // Mount-once by design: the parent remounts the component (new key) for
    // restarts, and sessionId back-fill must not tear the terminal down.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabKey, refit]);

  const canSend = selectionToPrompt(selection) !== null;

  return (
    <div className="vlm-terminal-shell" style={{ display: active ? 'block' : 'none' }}>
      <div ref={hostRef} className="vlm-terminal-host" />
      {canSend && (
        <button
          type="button"
          className="vlm-terminal-selection-send"
          onClick={() => window.dispatchEvent(new CustomEvent('vlm-terminal-send-to-chat'))}
        >
          <MessageSquareShare className="h-3 w-3" aria-hidden />
          {t('terminal.sendSelection')}
        </button>
      )}
    </div>
  );
}
