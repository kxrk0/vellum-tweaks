import type { SecretStore } from '../secrets';
import type { ProviderId } from '@shared/types';
import { getProvider } from './registry';

/**
 * Resolve the cheapest/fastest model available for ad-hoc tasks like
 * title generation, terminal-AI suggestions, and chain-of-thought
 * compaction. Priority:
 *   1. Anthropic Haiku 4.5 (fast, cheap, function-calling capable)
 *   2. OpenAI GPT-4o-mini
 *   3. The user's current provider's cheapest model
 *
 * Returns null when no provider is configured. Callers should fall back
 * gracefully — these features are nice-to-have, not essential.
 */
export interface FastModelHandle {
  fastProvider: NonNullable<ReturnType<typeof getProvider>>;
  fastModel: string;
  fastApiKey: string;
}

export async function resolveFastModel(
  store: SecretStore,
  currentProvider: ProviderId
): Promise<FastModelHandle | null> {
  // Try Haiku first.
  const anthropicKey = await store.getApiKey('anthropic');
  if (anthropicKey) {
    const p = getProvider('anthropic');
    if (p) {
      return {
        fastProvider: p,
        fastModel: 'claude-haiku-4-5-20251001',
        fastApiKey: anthropicKey,
      };
    }
  }
  // Try GPT-4o-mini.
  const openaiKey = await store.getApiKey('openai');
  if (openaiKey) {
    const p = getProvider('openai');
    if (p) {
      return {
        fastProvider: p,
        fastModel: 'gpt-4o-mini',
        fastApiKey: openaiKey,
      };
    }
  }
  // Fall back to the current provider's cheapest DEPENDABLE model.
  const currentKey = await store.getApiKey(currentProvider);
  if (currentKey) {
    const p = getProvider(currentProvider);
    if (p && p.models.length > 0) {
      // Ollama Cloud's catalogue carries `freeTier` for the models every plan
      // includes; the rest need a subscription this account may not have.
      // Measured 2026-09-02: the cheapest "paid" pick was kimi-k2.7-code,
      // which answered "this model requires a subscription" — and the
      // explore subagent, which asks for `fast`, died on its first request.
      const cheapest =
        (currentProvider === 'ollama' ? pickIncludedTier(p.models) : undefined) ??
        pickCheapestDependable(p.models);
      if (cheapest) {
        return {
          fastProvider: p,
          fastModel: cheapest.id,
          fastApiKey: currentKey,
        };
      }
    }
  }
  return null;
}

/**
 * A free-tier model id — OpenRouter's `:free` suffix and friends.
 *
 * These are promotional slots, not products: they get retired, renamed and
 * rate-limited without notice. That matters here because a zero price sorts
 * FIRST under "cheapest", so the fast path picked a free model every time and
 * a retired one produced `404 This model is unavailable for free` on every
 * single auto-title. Cost is the tiebreaker, not the whole ordering.
 */
export function isFreeTierModel(id: string): boolean {
  return /(^|[:/\-])free($|[:/\-])/i.test(id);
}

/**
 * The smallest model a provider includes in every plan — Ollama's
 * `freeTier` entries. The 20B is preferred: it is the fast one, and "fast"
 * is what the caller asked for.
 */
export function pickIncludedTier(
  models: readonly { id: string; freeTier?: boolean }[]
): { id: string } | undefined {
  const included = models.filter((m) => m.freeTier);
  // Not /20b/ — that matches 120b too.
  return included.find((m) => /(^|[^0-9])20b/i.test(m.id)) ?? included[0];
}

/**
 * Cheapest model that is not a free-tier slot. Free models are kept as a
 * last resort — a provider that offers nothing else should still get a fast
 * model rather than none.
 */
export function pickCheapestDependable(
  models: readonly { id: string; inputCostPerMTok: number }[]
): { id: string } | undefined {
  const byCost = [...models].sort((a, b) => a.inputCostPerMTok - b.inputCostPerMTok);
  return byCost.find((m) => !isFreeTierModel(m.id)) ?? byCost[0];
}
