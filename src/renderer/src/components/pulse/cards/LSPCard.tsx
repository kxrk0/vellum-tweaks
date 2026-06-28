import { useEffect, useState } from 'react';
import { AlertCircle } from 'lucide-react';
import { useMonaco } from '@monaco-editor/react';
import type { PulseLsp } from '@shared/types';

interface DiagDotProps {
  color: string;
  count: number;
  label: string;
}

function DiagDot({ color, count, label }: DiagDotProps) {
  return (
    <div className="flex flex-col items-center gap-0.5">
      <div className="flex items-center gap-1">
        <span className="h-1.5 w-1.5 rounded-full shrink-0" style={{ backgroundColor: color }} />
        <span className="tabular-nums text-[13px] font-medium text-text-primary">{count}</span>
      </div>
      <span className="vlm-mono-caps text-[9px] text-text-tertiary">{label}</span>
    </div>
  );
}

/** Poll Monaco's global marker registry every second and aggregate severity counts. */
function useMonacoMarkerCounts(): PulseLsp {
  const monaco = useMonaco();
  const [counts, setCounts] = useState<PulseLsp>({ errors: 0, warnings: 0, info: 0, hints: 0 });

  useEffect(() => {
    if (!monaco) return;

    function aggregate(): void {
      if (!monaco) return;
      const markers = monaco.editor.getModelMarkers({});
      let errors = 0, warnings = 0, info = 0, hints = 0;
      for (const m of markers) {
        switch (m.severity) {
          case monaco.MarkerSeverity.Error:   errors++;   break;
          case monaco.MarkerSeverity.Warning: warnings++; break;
          case monaco.MarkerSeverity.Info:    info++;     break;
          case monaco.MarkerSeverity.Hint:    hints++;    break;
        }
      }
      setCounts((prev) => {
        if (prev.errors === errors && prev.warnings === warnings &&
            prev.info === info && prev.hints === hints) return prev;
        return { errors, warnings, info, hints };
      });
    }

    aggregate();
    const id = setInterval(aggregate, 1000);
    return () => clearInterval(id);
  }, [monaco]);

  return counts;
}

export function LSPCard() {
  const lsp = useMonacoMarkerCounts();

  const allClean =
    lsp.errors === 0 && lsp.warnings === 0 && lsp.info === 0 && lsp.hints === 0;

  return (
    <div className="vlm-surface-card p-[14px]">
      {/* Header */}
      <div className="mb-2 flex items-center gap-1.5">
        <AlertCircle size={14} className="text-text-tertiary shrink-0" />
        <span className="vlm-mono-caps tracking-[0.12em] text-[10px] text-text-tertiary">
          DIAGNOSTICS
        </span>
      </div>

      {/* Body */}
      {allClean ? (
        <div className="flex items-center gap-1.5">
          <span className="h-1.5 w-1.5 rounded-full bg-[#4ade80] shrink-0" />
          <span className="text-[14px] text-text-primary">Clean</span>
        </div>
      ) : (
        <div className="flex items-center gap-4">
          <DiagDot color="#ef4444" count={lsp.errors} label="ERRORS" />
          <DiagDot color="#f59e0b" count={lsp.warnings} label="WARN" />
          <DiagDot color="#3b82f6" count={lsp.info} label="INFO" />
          <DiagDot color="#6b7280" count={lsp.hints} label="HINT" />
        </div>
      )}
    </div>
  );
}
