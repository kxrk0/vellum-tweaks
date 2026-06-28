/**
 * DebugConsole.tsx — collapsible REPL + output stream.
 *
 * Shows stdout/stderr/console output from the debuggee.
 * Input bar evaluates expressions in the current frame.
 */

import { useState, useRef, useEffect, type ReactElement, type KeyboardEvent } from 'react';
import { ChevronRight, Terminal, Trash2 } from 'lucide-react';
import { cn } from '@/lib/cn';
import { useDebug } from '@/stores/debug';

export function DebugConsole(): ReactElement {
  const [collapsed, setCollapsed] = useState(false);
  const [input, setInput] = useState('');
  const bottomRef = useRef<HTMLDivElement>(null);

  const entries = useDebug((s) => s.consoleEntries);
  const clearConsole = useDebug((s) => s.clearConsole);
  const appendConsole = useDebug((s) => s.appendConsole);
  const activeFrameId = useDebug((s) => s.activeFrameId);
  const session = useDebug((s) => s.session);

  // Auto-scroll to bottom on new entries.
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'auto' });
  }, [entries.length]);

  async function handleSubmit(): Promise<void> {
    const expr = input.trim();
    if (!expr) return;
    setInput('');

    // Echo the input.
    appendConsole({ category: 'console', output: `> ${expr}\n` });

    if (session.status !== 'paused') {
      appendConsole({ category: 'stderr', output: 'Not paused — cannot evaluate\n' });
      return;
    }

    try {
      const result = await window.api.debug.evaluate(expr, activeFrameId ?? undefined);
      appendConsole({ category: 'stdout', output: `${result.value}\n` });
    } catch (err) {
      appendConsole({
        category: 'stderr',
        output: `Error: ${err instanceof Error ? err.message : String(err)}\n`,
      });
    }
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>): void {
    if (e.key === 'Enter') void handleSubmit();
  }

  return (
    <div className="vlm-debug-section vlm-debug-console-section">
      <div className="vlm-debug-section-header-row">
        <button
          type="button"
          className="vlm-debug-section-header"
          onClick={() => setCollapsed((c) => !c)}
          aria-expanded={!collapsed}
        >
          <ChevronRight
            size={12}
            className={cn('vlm-debug-chevron', !collapsed && 'is-open')}
          />
          <Terminal size={12} className="opacity-60" />
          <span>Debug Console</span>
        </button>
        <button
          type="button"
          className="vlm-debug-section-action"
          title="Clear console"
          onClick={clearConsole}
        >
          <Trash2 size={11} />
        </button>
      </div>

      {!collapsed && (
        <div className="vlm-debug-console-body">
          <div className="vlm-debug-console-output">
            {entries.length === 0 ? (
              <div className="vlm-debug-empty">No output</div>
            ) : (
              entries.map((entry) => (
                <div
                  key={entry.id}
                  className={cn('vlm-debug-console-line', `is-${entry.category}`)}
                >
                  <span className="vlm-debug-console-text">{entry.text}</span>
                </div>
              ))
            )}
            <div ref={bottomRef} />
          </div>

          <div className="vlm-debug-console-input-row">
            <span className="vlm-debug-console-prompt">{'>'}</span>
            <input
              type="text"
              className="vlm-debug-console-input"
              placeholder="Evaluate expression..."
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={onKeyDown}
              spellCheck={false}
            />
          </div>
        </div>
      )}
    </div>
  );
}
