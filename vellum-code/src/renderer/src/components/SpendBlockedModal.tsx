import { useRef, useState, useEffect } from 'react';
import { AlertTriangle } from 'lucide-react';
import { useSpend } from '@/stores/spend';
import { useChat } from '@/stores/chat';
import { host } from '@/lib/host';

function fmt(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(0)}K`;
  return String(n);
}

/**
 * Full-screen blocking modal that fires once when `status.blocked` transitions
 * false→true (or starts as true on first hydration).
 *
 * Dismiss state lives in a session-scoped ref — it survives re-renders but
 * resets on page reload, so the user will be informed again if a new block
 * occurs in a fresh session.
 */
export function SpendBlockedModal(): React.ReactElement | null {
  const blocked = useSpend((s) => s.status?.blocked);
  const status = useSpend((s) => s.status);

  // Track previous blocked value to detect the false→true edge.
  const prevBlockedRef = useRef<boolean | undefined>(undefined);
  // Once dismissed for this session, we never re-show for the same block epoch.
  const dismissedRef = useRef(false);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const prev = prevBlockedRef.current;
    prevBlockedRef.current = blocked;

    if (blocked === true && prev !== true) {
      // Edge triggered: either initial load-as-true or false→true transition.
      dismissedRef.current = false; // new block epoch — reset dismiss
      setVisible(true);
    }
  }, [blocked]);

  if (!visible || dismissedRef.current || !status) return null;

  const { limits, usage, blockedReason } = status;

  function dismiss() {
    dismissedRef.current = true;
    setVisible(false);
  }

  function openSpendSettings() {
    window.dispatchEvent(
      new CustomEvent('vlm:open-settings', { detail: { tab: 'spend-limits' } })
    );
    dismiss();
  }

  function switchToOllama() {
    // Local-only fallback when the user hits a paid-provider limit. Ollama
    // ignores the spend budget entirely because it has no usage cost; the
    // user just needs the daemon running and a pulled model.
    useChat.getState().setModel('ollama', 'llama3.2');
    host.send({ type: 'change-model', provider: 'ollama', model: 'llama3.2' });
    dismiss();
  }

  const activeProvider = useChat.getState().provider;
  const showOllamaHint = activeProvider !== 'ollama';

  return (
    <div
      className="vlm-spend-blocked-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="vlm-spend-blocked-title"
      onClick={(e) => { if (e.target === e.currentTarget) dismiss(); }}
    >
      <div className="vlm-spend-blocked-panel">
        <div className="vlm-spend-blocked-icon" aria-hidden="true">
          <AlertTriangle />
        </div>

        <h2 className="vlm-spend-blocked-title" id="vlm-spend-blocked-title">
          Spend limit reached
        </h2>

        <p className="vlm-spend-blocked-body">
          {blockedReason === 'daily'
            ? 'Your daily token budget is exhausted. New requests are paused until midnight.'
            : blockedReason === 'monthly'
            ? 'Your monthly token budget is exhausted. New requests are paused until next month.'
            : 'A token budget has been exhausted. Increase your limits to continue.'}
        </p>

        <dl className="vlm-spend-blocked-stats">
          {/* Daily row */}
          <div className="vlm-spend-blocked-stat">
            <dt>Today</dt>
            <dd>
              <span className="vlm-spend-blocked-stat-used">{fmt(usage.today.total)}</span>
              {limits.dailyTokens !== null && (
                <span className="vlm-spend-blocked-stat-limit"> / {fmt(limits.dailyTokens)}</span>
              )}
              <span className="vlm-spend-blocked-stat-unit"> tok</span>
            </dd>
          </div>

          {/* Monthly row */}
          <div className="vlm-spend-blocked-stat">
            <dt>This month</dt>
            <dd>
              <span className="vlm-spend-blocked-stat-used">{fmt(usage.month.total)}</span>
              {limits.monthlyTokens !== null && (
                <span className="vlm-spend-blocked-stat-limit"> / {fmt(limits.monthlyTokens)}</span>
              )}
              <span className="vlm-spend-blocked-stat-unit"> tok</span>
            </dd>
          </div>
        </dl>

        <div className="vlm-spend-blocked-actions">
          <button
            type="button"
            className="vlm-spend-blocked-btn vlm-spend-blocked-btn--primary"
            onClick={openSpendSettings}
          >
            Increase limit
          </button>
          {showOllamaHint && (
            <button
              type="button"
              className="vlm-spend-blocked-btn vlm-spend-blocked-btn--ghost"
              onClick={switchToOllama}
              title="Local-only model — no usage cost, ignores the spend budget"
            >
              Switch to Ollama
            </button>
          )}
          <button
            type="button"
            className="vlm-spend-blocked-btn vlm-spend-blocked-btn--ghost"
            onClick={dismiss}
          >
            Continue
          </button>
        </div>
      </div>
    </div>
  );
}
