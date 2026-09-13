import { OpenAICompatibleProvider } from './openai-compatible';
import type { ModelMetadata } from './types';

/**
 * DeepSeek direct provider — `api.deepseek.com/v1`.
 *
 * The catalogue is exactly what the API serves: `deepseek-flash` and
 * `deepseek-v4-pro`. It used to name `deepseek-chat` (V3) and
 * `deepseek-reasoner` (R1) — both retired — so every entry in the static
 * table was a model that no longer answers, and the two that DO answer
 * arrived through the unknown-model fallback wearing a 32 K window and a
 * price of zero. A 1 M model described as 32 K makes the context gauge and
 * the compactor lie in opposite directions, and a price of zero makes the
 * spend ledger report nothing for a paid account.
 *
 * Prices are the PEAK figures (off-peak, 16:30–00:30 UTC, is roughly half)
 * so a user is never surprised by a bill larger than the estimate.
 * `cacheHitDiscount` is the documented cache-hit input rate over the
 * cache-miss one — DeepSeek's cache is the cheapest in the industry and the
 * ratio is what makes that visible.
 *
 * `maxOutputTokens` is deliberately absent on both: the documented ceiling is
 * 384 K, and asserting a number that large on every request is worse than
 * letting the provider apply the model's own maximum.
 */

const STATIC_MODELS: ModelMetadata[] = [
  {
    id: 'deepseek-flash',
    displayName: 'DeepSeek Flash',
    contextWindow: 1_000_000,
    inputCostPerMTok: 0.3,
    outputCostPerMTok: 1.2,
    cacheHitDiscount: 0.02,
    supportsVision: true,
    supportsFunctionCalling: true,
    supportsParallelToolUse: true,
    supportsStreaming: true,
    supportsExtendedThinking: true
  },
  {
    id: 'deepseek-v4-pro',
    displayName: 'DeepSeek V4 Pro',
    contextWindow: 1_000_000,
    inputCostPerMTok: 1.32,
    outputCostPerMTok: 3.96,
    cacheHitDiscount: 0.033,
    supportsVision: false,
    supportsFunctionCalling: true,
    supportsParallelToolUse: true,
    supportsStreaming: true,
    supportsExtendedThinking: true
  }
];

export class DeepSeekProvider extends OpenAICompatibleProvider {
  constructor() {
    super({
      id: 'deepseek',
      displayName: 'DeepSeek',
      baseURL: 'https://api.deepseek.com/v1',
      staticModels: STATIC_MODELS,
      mapModel: (raw) => {
        if (!raw || typeof raw !== 'object') return null;
        const r = raw as { id?: string };
        if (!r.id) return null;
        const known = STATIC_MODELS.find((m) => m.id === r.id);
        if (known) return known;
        // An id the table has not caught up with. DeepSeek has shipped one
        // context size across its whole line since V4, so inheriting it beats
        // the old 32 K guess — which was small enough to make the compactor
        // fire on a chat that had barely started.
        return {
          id: r.id,
          displayName: r.id,
          contextWindow: 1_000_000,
          inputCostPerMTok: 0,
          outputCostPerMTok: 0,
          supportsFunctionCalling: true,
          supportsParallelToolUse: true,
          supportsStreaming: true
        };
      }
    });
  }
}
