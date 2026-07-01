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
export function formatSpendCost(usd: number | undefined): string | null {
  if (usd === undefined) return null;
  if (usd === 0) return '$0.00';
  if (usd < 0.01) return '<$0.01';
  return `$${usd.toFixed(2)}`;
}
