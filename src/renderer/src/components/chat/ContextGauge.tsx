import { useEffect } from 'react';
import { useChat } from '@/stores/chat';
import { useChatSessions } from '@/stores/chat-sessions';
import { t } from '@/i18n';

/**
 * ContextGauge — the permanent context-window meter sitting LEFT of the
 * model picker (Codex register: "Context window: N% used"). Unlike the old
 * ≥70%-only status pill, this is always on: knowing the window is at 3% is
 * as much signal as knowing it is at 80%. Ink follows the tier — muted
 * while calm, warning as auto-compact approaches. Click compacts now.
 *
 * Owns its own feed: it seeds from getBreakdown and follows onUsageUpdate.
 * (The old TokenMeter carried this subscription but was mounted nowhere —
 * the tokenUsage store sat permanently null, which is why the previous
 * status-line pill never appeared.)
 */
export function ContextGauge() {
  const tokenUsage = useChat((s) => s.tokenUsage);

  // Re-seeded on every switch: the reading belongs to a conversation, and the
  // broadcast it otherwise waits for only fires while a turn is running. The
  // old number is cleared first — no reading at all beats one from a chat the
  // user has left (user screenshots 2026-09-14, a new chat reading 39%).
  const activeChatId = useChatSessions((s) => s.activeChatId);
  useEffect(() => {
    const api = window.api?.context;
    if (!api) return;
    let alive = true;
    useChat.getState().setTokenUsage(null);
    api.getBreakdown()
      .then((b) => { if (alive) useChat.getState().setTokenUsage(b); })
      .catch(() => { /* no agent session yet */ });
    const offUsage = api.onUsageUpdate((b) => useChat.getState().setTokenUsage(b));
    return () => { alive = false; offUsage?.(); };
  }, [activeChatId]);

  // `NaN <= 0` is false, so a NaN slipped straight through the old guard and
  // the pill read "NaN%" — which is what a single unhandled block type in the
  // token estimator produced (an image the user attached returned undefined,
  // and one undefined poisons the whole sum). The estimator is exhaustive now;
  // this stays because a number that is not a number is not a reading.
  if (!tokenUsage || !Number.isFinite(tokenUsage.max) || !Number.isFinite(tokenUsage.current)) return null;
  if (tokenUsage.max <= 0) return null;

  const ratio = Math.min(1, tokenUsage.current / tokenUsage.max);
  const pct = Math.round(ratio * 100);
  // The point auto-compact ACTUALLY fires for this window, which is not a
  // constant: a model declaring 1,000,000 tokens compacts at 0.15, because the
  // ratio has an absolute ceiling beside it. The fallback matches the
  // compactor's own default — the old 0.85 here contradicted the 0.75 in
  // compactor.ts, so the two disagreed about the thing they both drew.
  const autoAt = tokenUsage.autoCompactAt ?? 0.75;
  const auto = Math.round(autoAt * 100);
  const danger = ratio >= autoAt;
  // "Approaching" is a fraction of the way to the event, not a fixed 0.7 —
  // against a 0.15 compaction point a flat 0.7 sits PAST danger, so the tiers
  // came out in the wrong order on exactly the windows that needed them.
  const loud = ratio >= autoAt * 0.85;

  const fmt = (n: number): string =>
    n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n);

  return (
    <button
      type="button"
      onClick={() => { void window.api?.context?.compactNow({ reason: 'manual' }); }}
      title={t('status.ctxGaugeTitle', {
        pct,
        left: 100 - pct,
        current: fmt(tokenUsage.current),
        max: fmt(tokenUsage.max),
        auto,
      })}
      aria-label={t('status.ctxGaugeAria', { pct })}
      className="vlm-ctx-gauge vlm-focus-ring"
      style={danger ? { color: 'var(--warning)' } : loud ? { color: 'var(--text-secondary)' } : undefined}
    >
      <svg width="11" height="11" viewBox="0 0 12 12" aria-hidden className="shrink-0">
        <circle cx="6" cy="6" r="4.6" fill="none" stroke="var(--vlm-soft-border-hover)" strokeWidth="1.6" />
        <circle
          cx="6"
          cy="6"
          r="4.6"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeDasharray={`${Math.max(0.6, ratio * 28.9)} 28.9`}
          strokeLinecap="round"
          transform="rotate(-90 6 6)"
        />
      </svg>
      <span className="vlm-ctx-gauge-num">{pct}%</span>
    </button>
  );
}
