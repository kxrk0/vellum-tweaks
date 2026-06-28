/**
 * CallStackPanel.tsx — collapsible call stack: threads + frames.
 */

import { useState, type ReactElement } from 'react';
import { ChevronRight, Layers } from 'lucide-react';
import { cn } from '@/lib/cn';
import { useDebug } from '@/stores/debug';

function basename(filePath: string): string {
  return filePath.replace(/\\/g, '/').split('/').pop() ?? filePath;
}

interface Props {
  onSelectFrame: (frameId: number) => void;
  onOpenFile: (filePath: string, line: number) => void;
}

export function CallStackPanel({ onSelectFrame, onOpenFile }: Props): ReactElement {
  const [collapsed, setCollapsed] = useState(false);
  const threads = useDebug((s) => s.threads);
  const frames = useDebug((s) => s.frames);
  const activeFrameId = useDebug((s) => s.activeFrameId);
  const session = useDebug((s) => s.session);

  const empty = threads.length === 0 && session.status !== 'paused';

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
        <Layers size={12} className="opacity-60" />
        <span>Call Stack</span>
      </button>

      {!collapsed && (
        <div className="vlm-debug-section-body">
          {empty ? (
            <div className="vlm-debug-empty">No stack trace</div>
          ) : (
            <>
              {threads.length > 0 && (
                <div className="vlm-debug-thread-label">
                  Thread {threads[0]?.id ?? ''}: {threads[0]?.name ?? ''}
                </div>
              )}
              {frames.map((frame) => {
                const isActive = frame.id === activeFrameId;
                const fileName = frame.filePath
                  ? basename(frame.filePath)
                  : '<unknown>';
                return (
                  <button
                    key={frame.id}
                    type="button"
                    className={cn('vlm-debug-frame', isActive && 'is-active')}
                    onClick={() => {
                      onSelectFrame(frame.id);
                      if (frame.filePath) onOpenFile(frame.filePath, frame.line);
                    }}
                    title={frame.filePath ? `${frame.filePath}:${frame.line}` : frame.name}
                  >
                    <span className="vlm-debug-frame-name truncate">{frame.name}</span>
                    <span className="vlm-debug-frame-loc shrink-0">
                      {fileName}:{frame.line}
                    </span>
                  </button>
                );
              })}
            </>
          )}
        </div>
      )}
    </div>
  );
}
