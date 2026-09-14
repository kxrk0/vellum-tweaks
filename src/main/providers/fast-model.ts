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
        pickCheapestDependable(await availableOf(p, currentKey));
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
/** Providers whose catalogue this process has already asked for. */
const catalogueFetched = new Set<string>();

/**
 * The models a provider's key can actually call.
 *
 * `provider.models` is the static table — on a provider that retires ids it
 * lists things that may no longer exist. Google's account showed it: the live
 * list held 2.5 and 3.x only, the table still offered 2.0, and every auto-title
 * died with `404 (no body)` (log, 2026-09-14).
 *
 * The live list only exists once something has asked for it, and nothing had:
 * the model picker fetches it when the USER opens the picker, and the
 * auto-titler runs long before that. So this asks, once per provider per
 * process, and falls back to the table when the fetch cannot be had.
 */
async function availableOf(
  p: {
    id: string;
    models: readonly { id: string; inputCostPerMTok: number }[];
    fetchAvailableModels?: (key: string) => Promise<readonly { id: string; inputCostPerMTok: number }[]>;
  },
  apiKey: string
): Promise<readonly { id: string; inputCostPerMTok: number }[]> {
  const live = (p as { availableModels?: () => readonly { id: string; inputCostPerMTok: number }[] })
    .availableModels;
  const known = typeof live === 'function' ? live.call(p) : p.models;
  if (known !== p.models && known.length > 0) return known;

  if (typeof p.fetchAvailableModels === 'function' && !catalogueFetched.has(p.id)) {
    catalogueFetched.add(p.id);
    try {
      const fetched = await p.fetchAvailableModels(apiKey);
      if (fetched.length > 0) return fetched;
    } catch {
      // The table is the floor; a background errand does not surface this.
    }
  }
  return p.models;
}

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
/**
 * Models that answer something other than a chat: speech, images, video,
 * embeddings, answer-attribution. A catalogue fetched live is full of them —
 * Google's list alone carries TTS, Imagen and Veo — and the auto-titler asking
 * one of those for a sentence is a 404 (log, 2026-09-14).
 */
function isNotAChatModel(id: string): boolean {
  return /(^|[-_/:.])(tts|embedding|embed|imagen|image|veo|video|audio|aqa|vision|ocr)($|[-_/:.])/i.test(
    id
  );
}

/**
 * The cheapest model worth trusting for a background errand.
 *
 * Cost is the ORDER, not the whole rule:
 *  - a model with no published price sorts last rather than first. `NaN` in a
 *    comparator makes the sort order undefined, which is how the picker
 *    started handing back whatever happened to be first in the list;
 *  - a free-tier slot is a promotion, not a product, and is taken only when
 *    nothing else exists;
 *  - a model that does not do chat is never taken at all.
 */
export function pickCheapestDependable(
  models: readonly { id: string; inputCostPerMTok: number }[]
): { id: string } | undefined {
  const chat = models.filter((m) => !isNotAChatModel(m.id));
  const rank = (m: { inputCostPerMTok: number }): number =>
    Number.isFinite(m.inputCostPerMTok) ? m.inputCostPerMTok : Number.MAX_VALUE;
  const byCost = [...chat].sort((a, b) => rank(a) - rank(b));
  return byCost.find((m) => !isFreeTierModel(m.id)) ?? byCost[0];
}
