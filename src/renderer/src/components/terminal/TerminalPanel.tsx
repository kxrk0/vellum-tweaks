import { useCallback, useEffect, useRef, useState } from 'react';
// xterm + addons are ~450 kB of the renderer bundle and only matter once the
// panel is first opened — they're dynamic-imported inside the create effect.
// Types are free; the CSS is tiny and must be present before first paint.
import type { Terminal } from '@xterm/xterm';
import type { FitAddon } from '@xterm/addon-fit';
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
  /** True while the resize handle is being dragged. Refits are suppressed for
   *  the duration: resizing the pty on every pointer move makes a running TUI
   *  reflow dozens of times, littering scrollback with stale frames. One refit
   *  fires on release. */
  const draggingRef = useRef(false);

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
    let cleanup: (() => void) | null = null;
    setDead(false);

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
        // The child_process shim has no PTY, so it never maps \n → \r\n (ONLCR).
        // Without convertEol xterm treats a bare \n as line-feed only (down, same
        // column) → each line starts where the last ended (a staircase). This maps
        // \n → \r\n so lines return to column 0; harmless under a real PTY too.
        convertEol: true,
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
      term.open(hostRef.current);
      // The DOM renderer paints box/block characters straight from the font:
      // with lineHeight > 1 every row leaves a horizontal seam, and any glyph
      // the webfont lacks falls back to a different-metric font — TUI borders
      // look dashed and block-art logos look shredded. The WebGL renderer +
      // customGlyphs draws these as full-cell primitives. Fall back to the DOM
      // renderer silently when a WebGL context isn't available.
      try {
        const webgl = new WebglAddon();
        webgl.onContextLoss(() => webgl.dispose());
        term.loadAddon(webgl);
      } catch {
        /* WebGL unavailable — DOM renderer stays. */
      }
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
        .create({ cwd: workspaceRoot ?? undefined, cols: term.cols, rows: term.rows, reuse: true })
        .then((meta) => {
          if (disposed) {
            void window.api.terminal.dispose(meta.id);
            return;
          }
          sessionIdRef.current = meta.id;
          // Reattached to a live session (renderer reload) — replay its output
          // tail so the scrollback isn't blank.
          if (meta.replay) term.write(meta.replay);
          requestAnimationFrame(() => {
            if (disposed) return;
            refit();
            term.focus();
          });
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
          setDead(true);
        });

      cleanup = () => {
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
    })();

    return () => {
      disposed = true;
      cleanup?.();
      cleanup = null;
    };
  }, [started, generation, workspaceRoot, refit]);

  // Re-fit + focus when the panel opens or its height changes.
  useEffect(() => {
    if (!open || draggingRef.current) return;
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
      if (open && !draggingRef.current) refit();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [open, refit]);

  const onHandlePointerDown = useCallback(
    (e: React.PointerEvent): void => {
      e.preventDefault();
      draggingRef.current = true;
      const startY = e.clientY;
      const startH = useTerminal.getState().height;
      const maxH = Math.round(window.innerHeight * MAX_HEIGHT_RATIO);
      const onMove = (ev: PointerEvent): void => {
        setHeight(Math.min(maxH, startH + (startY - ev.clientY)));
      };
      const onUp = (): void => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        draggingRef.current = false;
        refit();
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    },
    [setHeight, refit]
  );

  /** Double-click on the handle cycles compact → half → tall so a TUI can be
   *  given a full-height view in one gesture instead of a drag. */
  const onHandleDoubleClick = useCallback((): void => {
    const presets = [0.32, 0.55, MAX_HEIGHT_RATIO].map((r) =>
      Math.round(window.innerHeight * r)
    );
    const current = useTerminal.getState().height;
    const next = presets.find((p) => p > current + 8) ?? presets[0]!;
    setHeight(next);
  }, [setHeight]);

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
            onDoubleClick={onHandleDoubleClick}
            role="separator"
            aria-orientation="horizontal"
            title="Drag to resize · double-click to cycle size"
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
      {/* The padding lives on the frame, NOT on the host: FitAddon measures the
          host's computed width, which under border-box includes padding — padding
          on the host itself makes fit() overestimate by ~2 columns and the right
          edge clips behind overflow:hidden. */}
      <div
        className="vlm-terminal-host-frame"
        style={{ display: open ? 'block' : 'none' }}
      >
        <div ref={hostRef} className="vlm-terminal-host" />
      </div>
    </div>
  );
}
