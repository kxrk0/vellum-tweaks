/**
 * HubSpendChip — compact "today's spend" indicator for the top bar.
 *
 * Pulls from the main process `SpendManager` via `window.api.spend`. Shows:
 *   - USD spent today, when the user has a price table configured
 *   - else token count (today's input + output), formatted "12.4k"
 *
 * Subtle yellow tint when the daily window is past the warn threshold (0.8
 * by default); red when blocked. Click opens the Spend Limits settings tab
 * — same `vlm:open-settings` event the rest of the chrome dispatches.
 *
 * Hides itself entirely when the SpendManager has no usage to report
 * (fresh install, never sent a request) so an empty top bar stays quiet.
 */

import { useEffect, useState } from 'react';
import type { SpendStatus } from '@shared/types';

function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return `${n}`;
}

function formatUsd(n: number): string {
  if (n >= 100) return `$${Math.round(n)}`;
  if (n >= 10) return `$${n.toFixed(1)}`;
  return `$${n.toFixed(2)}`;
}

function openSpendSettings(): void {
  window.dispatchEvent(
    new CustomEvent('vlm:open-settings', { detail: { tab: 'spend-limits' } })
  );
}

export function HubSpendChip() {
  const [status, setStatus] = useState<SpendStatus | null>(null);

  useEffect(() => {
    const api = window.api?.spend;
    if (!api) return;

    let cancelled = false;
    void api
      .getStatus()
      .then((s) => {
        if (!cancelled) setStatus(s);
      })
      .catch(() => {
        /* SpendManager not yet loaded — chip just stays hidden. */
      });

    const unsub = api.onChanged((s) => setStatus(s));
    return () => {
      cancelled = true;
      unsub();
    };
  }, []);

  if (!status) return null;

  const { usage, blocked, warnings, limits } = status;
  const todayTokens = usage.today.total;

  // Hide entirely when nothing has happened yet — empty chrome is better
  // than a chip showing "0 tok" forever on a fresh install.
  if (todayTokens === 0 && (usage.todayUsd ?? 0) === 0) return null;

  const dailyWarn = warnings.some((w) => w.period === 'daily');
  const stateClass = blocked
    ? 'is-blocked'
    : dailyWarn
      ? 'is-warm'
      : '';

  const showUsd = limits.priceTable !== undefined && usage.todayUsd !== undefined;
  const label = showUsd
    ? formatUsd(usage.todayUsd!)
    : `${formatTokens(todayTokens)} tok`;

  const monthSuffix = showUsd
    ? `${formatUsd(usage.monthUsd ?? 0)} this month`
    : `${formatTokens(usage.month.total)} tok this month`;

  const tooltip = [
    `Today: ${formatTokens(todayTokens)} tokens` +
      (showUsd ? ` · ${formatUsd(usage.todayUsd!)}` : ''),
    `Month: ${formatTokens(usage.month.total)} tokens` +
      (showUsd ? ` · ${formatUsd(usage.monthUsd ?? 0)}` : ''),
    blocked ? `BLOCKED (${status.blockedReason} cap reached)` : null,
    dailyWarn ? 'Daily warn threshold passed' : null,
    'Click to open Spend Limits.',
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <button
      type="button"
      className={`vlm-hub-spend-chip app-region-no-drag ${stateClass}`}
      onClick={openSpendSettings}
      title={tooltip}
      aria-label={`Spend today: ${label}, ${monthSuffix}`}
    >
      <span className="vlm-hub-spend-text">{label}</span>
    </button>
  );
}
