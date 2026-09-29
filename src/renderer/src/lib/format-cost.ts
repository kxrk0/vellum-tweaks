/**
 * Format a today/month USD spend figure into the status-bar cost label.
 *
 * The value comes from the spend manager's per-model price table:
 *   - `0`         → a known-free model (e.g. a local Ollama model has no price
 *                   entry, so its cost is 0) → "$0.00".
 *   - `undefined` → no price table is configured, so the real cost is unknown.
 *                   Returns `null` so the caller shows tokens alone instead of a
 *                   fabricated estimate. (The old code hard-coded Claude's
 *                   $3/$15-per-Mtok rates for EVERY model, inventing a dollar
 *                   cost for free/local models the user never paid for.)
 */
/** A token count at a glance: 912, 18.2K, 1.4M. */
export function formatTokenCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

/** A task's USD from the user's own price table (\$ per 1M tokens), or
 *  undefined when that model has no price — unknown is not zero. */
export function taskUsageUsd(
  usage: { inputTokens: number; outputTokens: number; model: string },
  priceTable: Record<string, { input: number; output: number }> | undefined
): number | undefined {
  const price = priceTable?.[usage.model];
  if (!price) return undefined;
  return (usage.inputTokens / 1_000_000) * price.input + (usage.outputTokens / 1_000_000) * price.output;
}

export function formatSpendCost(usd: number | undefined): string | null {
  if (usd === undefined) return null;
  if (usd === 0) return '$0.00';
  if (usd < 0.01) return '<$0.01';
  return `$${usd.toFixed(2)}`;
}
