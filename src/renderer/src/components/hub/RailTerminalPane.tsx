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
