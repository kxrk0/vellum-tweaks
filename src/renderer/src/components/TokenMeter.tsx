import { useEffect, useState } from 'react';
import { useChat } from '@/stores/chat';
import type { CompactProgress } from '@shared/types';
import { cn } from '@/lib/cn';

/* === Number formatter ================================================
   47000 → "47K" · 1500000 → "1.5M" · 999 → "999"
   Uses no-fraction display unless the mantissa is non-integer. */
function fmtTokens(n: number): string {
  if (n >= 1_000_000) {
    const v = n / 1_000_000;
    return `${v % 1 === 0 ? v.toFixed(0) : v.toFixed(1)}M`;
  }
  if (n >= 1_000) {
    const v = n / 1_000;
    return `${v % 1 === 0 ? v.toFixed(0) : v.toFixed(1)}K`;
  }
  return String(n);
}

/** Tier from fill ratio — drives bar color and optional danger border. */
function tier(ratio: number): 'safe' | 'warn' | 'danger' {
  if (ratio >= 0.8) return 'danger';
  if (ratio >= 0.6) return 'warn';
  return 'safe';
}

export function TokenMeter() {
  const tokenUsage         = useChat((s) => s.tokenUsage);
  const toggleContextInspector = useChat((s) => s.toggleContextInspector);

  /* Local compacting state — driven by onCompactProgress / onCompactDone.
     We don't put this in the store because it's purely presentational and
     the ContextInspectorOverlay worker owns the store slice for its own needs. */
  const [compacting, setCompacting] = useState(false);

  useEffect(() => {
    /* Seed with current breakdown as soon as we mount */
    const api = window.api?.context;
    if (!api) return;

    let alive = true;

    api.getBreakdown().then((b) => {
      if (alive) useChat.getState().setTokenUsage(b);
    }).catch(() => {/* silently ignore — no agent session yet */});

    const offUsage   = api.onUsageUpdate((b) => useChat.getState().setTokenUsage(b));
    const offProgress = api.onCompactProgress((p: CompactProgress) => {
      if (p.stage === 'done') {
        setCompacting(false);
      } else {
        setCompacting(true);
      }
    });
    const offDone = api.onCompactDone(() => setCompacting(false));

    return () => {
      alive = false;
      offUsage();
      offProgress();
      offDone();
    };
  }, []);

  /* Derive display values */
  const hasData = tokenUsage !== null;
  const current = tokenUsage?.current ?? 0;
  const max     = tokenUsage?.max ?? 0;
  const ratio   = hasData && max > 0 ? Math.min(current / max, 1) : 0;
  const t       = tier(ratio);
  const fillPct = `${(ratio * 100).toFixed(2)}%`;

  const tooltipText = hasData
    ? `${current.toLocaleString()} / ${max.toLocaleString()} tokens • ${tokenUsage!.provider} ${tokenUsage!.model}`
    : 'Context usage — no active session';

  return (
    <button
      type="button"
      onClick={toggleContextInspector}
      title={tooltipText}
      aria-label={tooltipText}
      className={cn(
        'vlm-token-meter app-region-no-drag',
        t === 'danger' && 'is-danger',
        compacting      && 'is-compacting',
        !hasData        && 'is-empty'
      )}
    >
      {/* Top row: tabular numbers */}
      <span className="vlm-token-meter-numbers">
        {hasData ? `${fmtTokens(current)} / ${fmtTokens(max)}` : '— / —'}
      </span>

      {/* Bottom row: fill bar */}
      <span className="vlm-token-meter-bar" aria-hidden>
        <span
          className={cn(
            'vlm-token-meter-fill',
            t === 'safe'   && 'is-safe',
            t === 'warn'   && 'is-warn',
            t === 'danger' && 'is-danger'
          )}
          style={{ width: fillPct }}
        />
      </span>
    </button>
  );
}
