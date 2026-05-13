/**
 * HubTokenChip — compact "current / max" tokens indicator for the top bar.
 *
 * Pulls from chat.tokenUsage (ContextBreakdown). Hides itself when usage
 * is null (no agent has run yet) or the model field doesn't match — keeps
 * the header quiet during empty Hub state. Click opens the existing
 * ContextInspectorOverlay so the user can see the per-section breakdown
 * without us re-implementing it here.
 */

import { useChat } from '@/stores/chat';

function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1000) return `${Math.round(n / 100) / 10}k`;
  return `${n}`;
}

export function HubTokenChip() {
  const usage = useChat((s) => s.tokenUsage);
  const toggleInspector = useChat((s) => s.toggleContextInspector);

  if (!usage || usage.max <= 0) return null;

  const ratio = Math.min(1, usage.current / usage.max);
  const isHot = ratio >= usage.autoCompactAt;
  const isWarm = ratio >= 0.5;
  const stateClass = isHot ? 'is-hot' : isWarm ? 'is-warm' : '';

  return (
    <button
      type="button"
      className={`vlm-hub-token-chip app-region-no-drag ${stateClass}`}
      onClick={toggleInspector}
      title={`Context: ${usage.current.toLocaleString('en-US')} / ${usage.max.toLocaleString('en-US')} tokens · click for breakdown`}
      aria-label="Open context inspector"
    >
      <span className="vlm-hub-token-fill" style={{ width: `${ratio * 100}%` }} aria-hidden />
      <span className="vlm-hub-token-text">
        {formatTokens(usage.current)}
        <span className="vlm-hub-token-sep">/</span>
        {formatTokens(usage.max)}
      </span>
    </button>
  );
}
