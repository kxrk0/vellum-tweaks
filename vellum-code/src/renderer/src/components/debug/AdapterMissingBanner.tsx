/**
 * AdapterMissingBanner.tsx — install hint when adapter is not found.
 * Mirrors the LSP missing-server banner in EditorPane.
 */

import type { ReactElement } from 'react';
import { X, AlertTriangle } from 'lucide-react';
import { useDebug } from '@/stores/debug';

export function AdapterMissingBanner(): ReactElement | null {
  const hint = useDebug((s) => s.adapterMissing);
  const setAdapterMissing = useDebug((s) => s.setAdapterMissing);

  if (!hint) return null;

  const label = hint.type === 'node' ? 'Node.js' : 'Python';

  return (
    <div className="vlm-debug-missing-banner">
      <AlertTriangle size={13} className="shrink-0 text-warning" />
      <span>
        <span className="font-semibold text-text-base">{label}</span>
        {' debug adapter not found. Install with '}
        <code className="rounded bg-bg-base px-1 py-0.5 font-mono text-[11px]">
          {hint.installHint}
        </code>
      </span>
      <button
        type="button"
        aria-label="Dismiss"
        onClick={() => setAdapterMissing(null)}
        className="ml-auto shrink-0 rounded p-0.5 hover:bg-bg-base"
      >
        <X size={13} />
      </button>
    </div>
  );
}
