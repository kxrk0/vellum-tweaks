/**
 * DebugToolbar.tsx — top toolbar: run controls + config picker.
 */

import { useState, type ReactElement } from 'react';
import {
  Play,
  Square,
  RotateCcw,
  Pause,
  ChevronRight,
  ArrowDown,
  ArrowUp,
  ChevronDown,
} from 'lucide-react';
import { cn } from '@/lib/cn';
import { useDebug } from '@/stores/debug';

export function DebugToolbar(): ReactElement {
  const session = useDebug((s) => s.session);
  const configs = useDebug((s) => s.configs);
  const activeConfig = useDebug((s) => s.activeConfig);
  const setActiveConfig = useDebug((s) => s.setActiveConfig);
  const setSession = useDebug((s) => s.setSession);
  const appendConsole = useDebug((s) => s.appendConsole);

  const [configMenuOpen, setConfigMenuOpen] = useState(false);

  const isRunning = session.status === 'running' || session.status === 'paused' || session.status === 'starting';
  const isPaused = session.status === 'paused';
  const isIdle = session.status === 'idle' || session.status === 'error';

  async function handleStart(): Promise<void> {
    if (!activeConfig) {
      // Prompt user to pick a config.
      appendConsole({ category: 'console', output: 'No launch config selected. Pick one from the dropdown.\n' });
      return;
    }
    try {
      await window.api.debug.start(activeConfig);
    } catch (err) {
      setSession({
        status: 'error',
        errorMessage: err instanceof Error ? err.message : String(err),
      });
    }
  }

  async function handleStop(): Promise<void> {
    try {
      await window.api.debug.stop();
    } catch { /* already dead */ }
  }

  return (
    <div className="vlm-debug-toolbar">
      {/* Config picker */}
      <div className="vlm-debug-config-row">
        <button
          type="button"
          className="vlm-debug-config-btn"
          onClick={() => setConfigMenuOpen((o) => !o)}
          title="Select launch configuration"
        >
          <span className="truncate">
            {activeConfig?.name ?? (configs.length === 0 ? 'No configs' : 'Select config...')}
          </span>
          <ChevronDown size={12} className="shrink-0 opacity-60" />
        </button>

        {configMenuOpen && configs.length > 0 && (
          <div className="vlm-debug-config-menu">
            {configs.map((c) => (
              <button
                key={c.name}
                type="button"
                className={cn('vlm-debug-config-item', activeConfig?.name === c.name && 'is-active')}
                onClick={() => { setActiveConfig(c); setConfigMenuOpen(false); }}
              >
                <span className="vlm-debug-config-type">{c.type}</span>
                <span className="truncate">{c.name}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Control strip */}
      <div className="vlm-debug-controls">
        {isIdle ? (
          <ToolBtn
            icon={<Play size={13} />}
            title="Start debugging (F5)"
            onClick={handleStart}
          />
        ) : (
          <ToolBtn
            icon={<RotateCcw size={13} />}
            title="Restart (Ctrl+Shift+F5)"
            onClick={async () => { await handleStop(); await handleStart(); }}
          />
        )}

        <ToolBtn
          icon={<Square size={13} />}
          title="Stop (Shift+F5)"
          disabled={isIdle}
          onClick={handleStop}
        />

        <div className="vlm-debug-divider" />

        <ToolBtn
          icon={<ChevronRight size={13} />}
          title="Continue (F5)"
          disabled={!isPaused}
          onClick={() => window.api.debug.continue()}
        />

        <ToolBtn
          icon={<Pause size={13} />}
          title="Pause (F6)"
          disabled={session.status !== 'running'}
          onClick={() => window.api.debug.pause()}
        />

        <div className="vlm-debug-divider" />

        <ToolBtn
          icon={<ArrowDown size={13} />}
          title="Step over (F10)"
          disabled={!isPaused}
          onClick={() => window.api.debug.stepOver()}
        />

        <ToolBtn
          icon={<ArrowDown size={13} className="rotate-90" />}
          title="Step into (F11)"
          disabled={!isPaused}
          onClick={() => window.api.debug.stepIn()}
        />

        <ToolBtn
          icon={<ArrowUp size={13} />}
          title="Step out (Shift+F11)"
          disabled={!isPaused}
          onClick={() => window.api.debug.stepOut()}
        />
      </div>

      {/* Status badge */}
      <div className={cn('vlm-debug-status', `is-${session.status}`)}>
        {session.status === 'idle' ? 'Idle' :
         session.status === 'starting' ? 'Starting...' :
         session.status === 'running' ? 'Running' :
         session.status === 'paused' ? `Paused${session.pausedReason ? ` (${session.pausedReason})` : ''}` :
         session.status === 'terminating' ? 'Stopping...' :
         session.status === 'error' ? `Error` : ''}
      </div>

      {session.status === 'error' && session.errorMessage && (
        <div className="vlm-debug-error-msg" title={session.errorMessage}>
          {session.errorMessage}
        </div>
      )}

      {/* Dismiss config menu on outside click */}
      {configMenuOpen && (
        <div
          className="vlm-debug-config-backdrop"
          onClick={() => setConfigMenuOpen(false)}
        />
      )}
    </div>
  );
}

interface ToolBtnProps {
  icon: ReactElement;
  title: string;
  disabled?: boolean;
  onClick: () => void;
}

function ToolBtn({ icon, title, disabled = false, onClick }: ToolBtnProps): ReactElement {
  return (
    <button
      type="button"
      className={cn('vlm-debug-tool-btn', disabled && 'is-disabled')}
      title={title}
      aria-label={title}
      disabled={disabled}
      onClick={onClick}
    >
      {icon}
    </button>
  );
}
