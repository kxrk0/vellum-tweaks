import { useCallback, useEffect, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { Eraser, ChevronDown, ChevronUp, RotateCw, SquareTerminal } from 'lucide-react';
import { useChat } from '@/stores/chat';
import { useTerminal } from '@/stores/terminal';
import { cn } from '@/lib/cn';
import { toast } from '@/lib/toast';

/**
 * TerminalPanel — bottom-docked, toggleable xterm.js terminal wired to the
 * main-process PTY (TerminalManager via window.api.terminal.*). The backend was
 * always present (it also backs the agent's execute_command); this is the user-
 * facing surface. The PTY session is created on first open and kept ALIVE across
 * toggles (only torn down on unmount / workspace change / shell exit), so hiding
 * the panel doesn't lose your shell, cwd, or a running process.
 */

// Ink & Gilt xterm theme — warm graphite surface, gilt caret (the signature),
// a desaturated/warm ANSI 16 (not the default garish set).
const INK_GILT_THEME = {
  background: '#0c0b0b',
  foreground: '#ECE7DC',
  cursor: '#C0A062',
  cursorAccent: '#0c0b0b',
  selectionBackground: 'rgba(192,160,98,0.24)',
  black: '#3A3733',
  red: '#C2615A',
  green: '#7FB39B',
  yellow: '#D2A24F',
  blue: '#6E8CA8',
  magenta: '#A87CA0',
  cyan: '#6FA8A0',
  white: '#A39C8E',
  brightBlack: '#514C44',
  brightRed: '#D4746C',
  brightGreen: '#93C4AD',
  brightYellow: '#E4B76A',
  brightBlue: '#87A2BC',
  brightMagenta: '#BE93B6',
  brightCyan: '#84BDB4',
  brightWhite: '#ECE7DC',
} as const;

const MAX_HEIGHT_RATIO = 0.7;
/** Height of the persistent collapsed toggle bar (matches the open header). */
const COLLAPSED_BAR_HEIGHT = 28;

export function TerminalPanel() {
  const open = useTerminal((s) => s.open);
  const height = useTerminal((s) => s.height);
  const setOpen = useTerminal((s) => s.setOpen);
  const setHeight = useTerminal((s) => s.setHeight);
  const workspaceRoot = useChat((s) => s.workspaceRoot);

  const hostRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const sessionIdRef = useRef<string | null>(null);

  const [started, setStarted] = useState(false);
  const [generation, setGeneration] = useState(0);
  const [focused, setFocused] = useState(false);
  const [dead, setDead] = useState(false);

  // Lazy: only spin up the shell once the panel is first opened.
  useEffect(() => {
    if (open) setStarted(true);
  }, [open]);

  const refit = useCallback((): void => {
    const term = termRef.current;
    const fit = fitRef.current;
    if (!term || !fit) return;
    try {
      fit.fit();
    } catch {
      /* host not laid out yet */
    }
    if (sessionIdRef.current) {
      void window.api.terminal.resize(sessionIdRef.current, term.cols, term.rows);
    }
  }, []);

  // Create + wire the terminal. Runs on first open and on a generation bump
  // (manual restart) / workspace change; cleanup (which disposes the session)
  // runs only on unmount / those dep changes — NOT on an open→close toggle.
  useEffect(() => {
    if (!started || !hostRef.current) return;
    let disposed = false;
    setDead(false);

    const term = new Terminal({
      fontFamily: '"Geist Mono Variable", ui-monospace, monospace',
      fontSize: 12.5,
      lineHeight: 1.35,
      cursorStyle: 'block',
      cursorBlink: true,
      // The child_process shim has no PTY, so it never maps \n → \r\n (ONLCR).
      // Without convertEol xterm treats a bare \n as line-feed only (down, same
      // column) → each line starts where the last ended (a staircase). This maps
      // \n → \r\n so lines return to column 0; harmless under a real PTY too.
      convertEol: true,
      theme: { ...INK_GILT_THEME },
      scrollback: 5000,
      allowProposedApi: true,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(hostRef.current);
    termRef.current = term;
    fitRef.current = fit;

    // Fit once BEFORE spawning the pty so the shell is born at the real terminal
    // width. A full-screen TUI (Claude Code, vim) reads its column count at
    // launch; spawning at the 80-col default and resizing afterwards races that
    // read, leaving the TUI convinced it has more columns than are visible — its
    // output then overflows the panel and clips on the right. cols is stable from
    // the first fit even while the panel is still animating open.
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
      setDead(true);
    });
    const dataSub = term.onData((data) => {
      if (sessionIdRef.current) void window.api.terminal.write(sessionIdRef.current, data);
    });

    // Select-to-copy + right-click paste (classic terminal ergonomics).
    const host = hostRef.current;
    const copySelection = (): boolean => {
      const sel = term.getSelection();
      if (sel.length === 0) return false;
      void window.api.clipboard.writeText(sel).then(() => toast.info('Copied to clipboard'));
      return true;
    };
    const onMouseUp = (): void => {
      if (term.hasSelection()) copySelection();
    };
    const onContextMenu = (e: MouseEvent): void => {
      e.preventDefault();
      // A selection under the cursor → copy it; otherwise paste the clipboard.
      if (copySelection()) return;
      void window.api.clipboard
        .readText()
        .then((text) => {
          if (text && sessionIdRef.current) {
            void window.api.terminal.write(sessionIdRef.current, text);
          }
        })
        .catch(() => {
          /* clipboard unavailable — no-op */
        });
    };
    host?.addEventListener('mouseup', onMouseUp);
    host?.addEventListener('contextmenu', onContextMenu);

    void window.api.terminal
      .create({ cwd: workspaceRoot ?? undefined, cols: term.cols, rows: term.rows })
      .then((meta) => {
        if (disposed) {
          void window.api.terminal.dispose(meta.id);
          return;
        }
        sessionIdRef.current = meta.id;
        requestAnimationFrame(() => {
          if (disposed) return;
          refit();
          term.focus();
        });
        // The Geist Mono webfont may still be loading when the first fit runs,
        // so xterm measures the cell with a fallback metric and picks the wrong
        // column count — a full-screen TUI (Claude Code, vim…) then overflows the
        // panel once the real, differently-sized font swaps in. Re-fit once
        // fonts settle so the pty's cols match what's actually on screen.
        if (document.fonts?.ready) {
          void document.fonts.ready.then(() => { if (!disposed) refit(); });
        }
      })
      .catch(() => {
        if (disposed) return;
        term.write('\r\n\x1b[2m[could not start a shell — check your default shell]\x1b[0m\r\n');
        setDead(true);
      });

    return () => {
      disposed = true;
      offOutput();
      offExit();
      dataSub.dispose();
      host?.removeEventListener('mouseup', onMouseUp);
      host?.removeEventListener('contextmenu', onContextMenu);
      if (sessionIdRef.current) void window.api.terminal.dispose(sessionIdRef.current);
      sessionIdRef.current = null;
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
    };
  }, [started, generation, workspaceRoot, refit]);

  // Re-fit + focus when the panel opens or its height changes.
  useEffect(() => {
    if (!open) return;
    const raf = requestAnimationFrame(() => {
      refit();
      termRef.current?.focus();
    });
    return () => cancelAnimationFrame(raf);
  }, [open, height, refit]);

  // Keep the pty dimensions in sync with the host box (window resize, sidebar toggle…).
  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      if (open) refit();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [open, refit]);

  const onHandlePointerDown = useCallback(
    (e: React.PointerEvent): void => {
      e.preventDefault();
      const startY = e.clientY;
      const startH = useTerminal.getState().height;
      const maxH = Math.round(window.innerHeight * MAX_HEIGHT_RATIO);
      const onMove = (ev: PointerEvent): void => {
        setHeight(Math.min(maxH, startH + (startY - ev.clientY)));
      };
      const onUp = (): void => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        refit();
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    },
    [setHeight, refit]
  );

  return (
    <div
      className={cn(
        'vlm-terminal-panel',
        open ? 'is-open' : 'is-collapsed',
        focused && 'is-focused',
        dead && 'is-dead'
      )}
      style={{ height: open ? height : COLLAPSED_BAR_HEIGHT }}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
    >
      {open ? (
        <>
          <div
            className="vlm-terminal-resize-handle"
            onPointerDown={onHandlePointerDown}
            role="separator"
            aria-orientation="horizontal"
            title="Drag to resize"
          />
          <div className="vlm-terminal-header">
            <span className="vlm-mono-caps vlm-terminal-eyebrow">
              {dead ? 'Terminal · exited' : 'Terminal'}
            </span>
            <div className="vlm-terminal-header-actions">
              {dead && (
                <button
                  type="button"
                  className="vlm-terminal-icon-btn"
                  title="Restart shell"
                  onClick={() => setGeneration((g) => g + 1)}
                >
                  <RotateCw size={13} strokeWidth={1.75} />
                </button>
              )}
              <button
                type="button"
                className="vlm-terminal-icon-btn"
                title="Clear"
                onClick={() => termRef.current?.clear()}
              >
                <Eraser size={13} strokeWidth={1.75} />
              </button>
              <button
                type="button"
                className="vlm-terminal-icon-btn"
                title="Hide terminal (Ctrl+`)"
                onClick={() => setOpen(false)}
              >
                <ChevronDown size={14} strokeWidth={1.75} />
              </button>
            </div>
          </div>
        </>
      ) : (
        <button
          type="button"
          className="vlm-terminal-bar"
          onClick={() => setOpen(true)}
          title="Open terminal (Ctrl+`)"
        >
          <SquareTerminal size={13} strokeWidth={1.75} />
          <span className="vlm-terminal-bar-label">Terminal</span>
          <ChevronUp size={13} strokeWidth={1.75} className="vlm-terminal-bar-chev" />
        </button>
      )}
      <div
        ref={hostRef}
        className="vlm-terminal-host"
        style={{ display: open ? 'block' : 'none' }}
      />
    </div>
  );
}
