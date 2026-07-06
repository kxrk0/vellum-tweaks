import { useEffect, useRef, useState } from 'react';
import { RotateCw } from 'lucide-react';
import { useChat } from '@/stores/chat';
import { TerminalView } from '../terminal/TerminalPanel';
import { getRailTerminalSessionId, setRailTerminalSessionId } from '@/lib/rail-terminal-session';
import { useT } from '@/i18n';

/**
 * RailTerminalPane — a real terminal embedded in the rail (Cursor #40).
 * Owns a DEDICATED PTY session (the bottom dock filters this id out of its
 * reattach sweep — one PTY on two xterms splits the output stream). The
 * session survives tab switches and renderer reloads; a workspace change
 * disposes it so the next shell starts in the new cwd.
 */
export function RailTerminalPane() {
  const tt = useT();
  const workspaceRoot = useChat((s) => s.workspaceRoot);
  const [nonce, setNonce] = useState(0);
  const [dead, setDead] = useState(false);
  const [sessionId, setSessionId] = useState<string | null>(() => getRailTerminalSessionId());

  // Workspace change: the shell belongs to the old cwd — dispose + respawn.
  const rootRef = useRef(workspaceRoot);
  useEffect(() => {
    if (rootRef.current === workspaceRoot) return;
    rootRef.current = workspaceRoot;
    const old = getRailTerminalSessionId();
    if (old) void window.api.terminal.dispose(old);
    setRailTerminalSessionId(null);
    setSessionId(null);
    setDead(false);
    setNonce((n) => n + 1);
  }, [workspaceRoot]);

  // The workspace may have changed while this pane was UNMOUNTED (another
  // tab open, rail collapsed) — the stored session then belongs to the old
  // cwd. Verify on mount; a stale one is disposed before the view attaches.
  useEffect(() => {
    const stored = getRailTerminalSessionId();
    if (!stored || !workspaceRoot) return;
    void window.api.terminal.list().then((sessions) => {
      const meta = sessions.find((s) => s.id === stored);
      if (meta && meta.cwd.replace(/\\/g, '/') !== workspaceRoot.replace(/\\/g, '/')) {
        void window.api.terminal.dispose(stored);
        setRailTerminalSessionId(null);
        setSessionId(null);
        setNonce((n) => n + 1);
      }
    }).catch(() => undefined);
    // Mount-only: later workspace changes are handled by the effect above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (dead) {
    return (
      <div className="vlm-rail-empty">
        <button
          type="button"
          className="vlm-rail-open-btn"
          onClick={() => { setDead(false); setNonce((n) => n + 1); }}
        >
          <RotateCw size={12} strokeWidth={1.75} aria-hidden className="mr-1 inline-block" />
          {tt('rail.restartTerminal')}
        </button>
      </div>
    );
  }

  return (
    <div className="vlm-rail-terminal">
      <TerminalView
        tabKey={`rail-${nonce}`}
        sessionId={sessionId}
        active
        cwd={workspaceRoot ?? undefined}
        controlsRef={null}
        onSession={(id) => { setRailTerminalSessionId(id); setSessionId(id); }}
        onDead={() => { setRailTerminalSessionId(null); setSessionId(null); setDead(true); }}
      />
    </div>
  );
}
