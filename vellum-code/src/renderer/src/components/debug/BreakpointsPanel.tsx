/**
 * BreakpointsPanel.tsx — list all breakpoints with enable/disable + jump + remove.
 */

import { useState, type ReactElement } from 'react';
import { ChevronRight, CircleDot, X, MapPin } from 'lucide-react';
import { cn } from '@/lib/cn';
import { useDebug } from '@/stores/debug';

function basename(filePath: string): string {
  return filePath.replace(/\\/g, '/').split('/').pop() ?? filePath;
}

interface Props {
  onOpenFile: (filePath: string, line: number) => void;
}

export function BreakpointsPanel({ onOpenFile }: Props): ReactElement {
  const [collapsed, setCollapsed] = useState(false);
  const breakpoints = useDebug((s) => s.breakpoints);
  const setBreakpointsForFile = useDebug((s) => s.setBreakpointsForFile);
  const removeBreakpoint = useDebug((s) => s.removeBreakpoint);
  const toggleBreakpoint = useDebug((s) => s.toggleBreakpoint);

  const allBps = Array.from(breakpoints.entries()).flatMap(([fp, bps]) =>
    bps.map((bp) => ({ ...bp, filePath: fp }))
  );

  async function handleToggle(filePath: string, line: number): Promise<void> {
    toggleBreakpoint(filePath, line);
    // Sync updated list to main.
    const updated = (breakpoints.get(filePath) ?? []).map((b) =>
      b.line === line ? { ...b, enabled: !b.enabled } : b
    );
    const result = await window.api.debug.setBreakpoints(filePath, updated).catch(() => updated);
    setBreakpointsForFile(filePath, result);
  }

  async function handleRemove(filePath: string, line: number): Promise<void> {
    const updated = (breakpoints.get(filePath) ?? []).filter((b) => b.line !== line);
    removeBreakpoint(filePath, line);
    await window.api.debug.setBreakpoints(filePath, updated).catch(() => undefined);
    setBreakpointsForFile(filePath, updated);
  }

  return (
    <div className="vlm-debug-section">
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
        <CircleDot size={12} className="opacity-60" />
        <span>Breakpoints</span>
        {allBps.length > 0 && (
          <span className="vlm-debug-section-count">{allBps.length}</span>
        )}
      </button>

      {!collapsed && (
        <div className="vlm-debug-section-body">
          {allBps.length === 0 ? (
            <div className="vlm-debug-empty">No breakpoints</div>
          ) : (
            allBps.map((bp) => (
              <div
                key={`${bp.filePath}:${bp.line}`}
                className={cn('vlm-debug-bp-row', !bp.enabled && 'is-disabled')}
              >
                {/* Enable/disable toggle */}
                <button
                  type="button"
                  className={cn('vlm-debug-bp-dot', !bp.enabled && 'is-disabled', bp.verified === false && 'is-unverified')}
                  title={bp.enabled ? 'Disable breakpoint' : 'Enable breakpoint'}
                  onClick={() => handleToggle(bp.filePath, bp.line)}
                >
                  <CircleDot size={11} />
                </button>

                {/* Jump to file */}
                <button
                  type="button"
                  className="vlm-debug-bp-location"
                  title={`${bp.filePath}:${bp.line}`}
                  onClick={() => onOpenFile(bp.filePath, bp.line)}
                >
                  <MapPin size={10} className="shrink-0 opacity-50" />
                  <span className="truncate">{basename(bp.filePath)}</span>
                  <span className="vlm-debug-bp-line shrink-0">:{bp.line}</span>
                </button>

                {/* Remove */}
                <button
                  type="button"
                  className="vlm-debug-bp-remove"
                  title="Remove breakpoint"
                  onClick={() => handleRemove(bp.filePath, bp.line)}
                >
                  <X size={10} />
                </button>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
