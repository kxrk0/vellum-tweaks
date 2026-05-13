/**
 * WatchPanel.tsx — user-defined watch expressions, evaluated against active frame.
 */

import { useState, type ReactElement, type KeyboardEvent } from 'react';
import { ChevronRight, Eye, Plus, X } from 'lucide-react';
import { cn } from '@/lib/cn';
import { useDebug } from '@/stores/debug';

export function WatchPanel(): ReactElement {
  const [collapsed, setCollapsed] = useState(false);
  const [addingExpr, setAddingExpr] = useState('');
  const [showInput, setShowInput] = useState(false);

  const watches = useDebug((s) => s.watches);
  const watchResults = useDebug((s) => s.watchResults);
  const addWatch = useDebug((s) => s.addWatch);
  const removeWatch = useDebug((s) => s.removeWatch);
  const setWatchResult = useDebug((s) => s.setWatchResult);
  const activeFrameId = useDebug((s) => s.activeFrameId);
  const session = useDebug((s) => s.session);

  async function evaluateWatch(expr: string): Promise<void> {
    if (session.status !== 'paused' || activeFrameId === null) {
      setWatchResult(expr, { name: expr, value: '<not paused>', variablesReference: 0 });
      return;
    }
    try {
      const result = await window.api.debug.evaluate(expr, activeFrameId);
      setWatchResult(expr, result);
    } catch {
      setWatchResult(expr, { name: expr, value: '<error>', variablesReference: 0 });
    }
  }

  function commitAdd(): void {
    const trimmed = addingExpr.trim();
    if (!trimmed) {
      setShowInput(false);
      setAddingExpr('');
      return;
    }
    addWatch(trimmed);
    evaluateWatch(trimmed);
    setAddingExpr('');
    setShowInput(false);
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>): void {
    if (e.key === 'Enter') commitAdd();
    if (e.key === 'Escape') { setShowInput(false); setAddingExpr(''); }
  }

  return (
    <div className="vlm-debug-section">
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
          <Eye size={12} className="opacity-60" />
          <span>Watch</span>
        </button>
        <button
          type="button"
          className="vlm-debug-section-action"
          title="Add watch expression"
          onClick={() => setShowInput(true)}
        >
          <Plus size={11} />
        </button>
      </div>

      {!collapsed && (
        <div className="vlm-debug-section-body">
          {showInput && (
            <div className="vlm-debug-watch-input-row">
              <input
                type="text"
                autoFocus
                className="vlm-debug-watch-input"
                placeholder="Expression..."
                value={addingExpr}
                onChange={(e) => setAddingExpr(e.target.value)}
                onKeyDown={onKeyDown}
                onBlur={commitAdd}
              />
            </div>
          )}

          {watches.length === 0 && !showInput ? (
            <div className="vlm-debug-empty">No watch expressions</div>
          ) : (
            watches.map((expr) => {
              const result = watchResults.get(expr);
              return (
                <div key={expr} className="vlm-debug-watch-row">
                  <span className="vlm-debug-var-name truncate">{expr}</span>
                  <span className="vlm-debug-var-sep">:</span>
                  <span
                    className="vlm-debug-var-value truncate"
                    title={result?.value ?? ''}
                  >
                    {result?.value ?? '...'}
                  </span>
                  <button
                    type="button"
                    className="vlm-debug-watch-remove"
                    title="Remove watch"
                    onClick={() => removeWatch(expr)}
                  >
                    <X size={10} />
                  </button>
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
