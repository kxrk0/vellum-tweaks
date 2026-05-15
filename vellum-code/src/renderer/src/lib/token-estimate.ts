/**
 * Token estimate — fast, model-agnostic heuristic for rough budget UX.
 *
 * Not a tokenizer; the real per-model BPE/SentencePiece counts only
 * matter at submission time and the providers return exact usage in the
 * response. This helper is for "how big is my draft right now?" UX.
 *
 * Mix of two signals:
 *   1) char count / 4   — the classic rough rule (~4 chars per token)
 *   2) word count       — long whitespace-separated tokens often map 1:1
 *
 * We take the max so short-but-many-words text (CJK, code, URL-heavy)
 * doesn't dramatically under-count.
 */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  const charBased = Math.ceil(text.length / 4);
  const wordBased = (text.match(/\S+/g) ?? []).length;
  return Math.max(charBased, wordBased);
}

/**
 * Project an input-only cost in USD given `inputCostPerMTok` (dollars per
 * million tokens — same field shape as ModelMetadataMsg). Returns 0 when
 * the model has no pricing metadata.
 */
export function estimateInputCostUsd(
  tokens: number,
  inputCostPerMTok: number | undefined | null
): number {
  if (!inputCostPerMTok || !Number.isFinite(inputCostPerMTok)) return 0;
  return (tokens / 1_000_000) * inputCostPerMTok;
}

/**
 * Format a USD cost to a compact display string. Caps at 4 decimal
 * places for tiny amounts; 2 for cents-and-up.
 */
export function formatUsd(cost: number): string {
  if (cost === 0) return '$0';
  if (cost < 0.01) return `$${cost.toFixed(4)}`;
  if (cost < 1) return `$${cost.toFixed(3)}`;
  return `$${cost.toFixed(2)}`;
}
