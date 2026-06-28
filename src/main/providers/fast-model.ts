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
  // Fall back to current provider's cheapest model.
  const currentKey = await store.getApiKey(currentProvider);
  if (currentKey) {
    const p = getProvider(currentProvider);
    if (p && p.models.length > 0) {
      const cheapest = [...p.models].sort(
        (a, b) => a.inputCostPerMTok - b.inputCostPerMTok
      )[0];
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
