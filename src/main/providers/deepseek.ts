import { OpenAICompatibleProvider } from './openai-compatible';
import type { ModelMetadata } from './types';

/**
 * DeepSeek direct provider — `api.deepseek.com/v1`. Two models worth
 * surfacing: V3 (general chat, fast and cheap) and R1 (reasoning).
 * Pricing is among the cheapest in the industry — V3 is ~$0.27/M
 * input, R1 ~$0.55/M, both via cache-aware routes that get even
 * cheaper for repeat content.
 *
 * Off-peak pricing (16:30-00:30 UTC) is roughly half of peak; the
 * static table below uses peak so users aren't surprised by higher
 * billing during the day.
 */

const STATIC_MODELS: ModelMetadata[] = [
  {
    id: 'deepseek-chat',
    displayName: 'DeepSeek V3',
    contextWindow: 64_000,
    maxOutputTokens: 8192,
    inputCostPerMTok: 0.27,
    outputCostPerMTok: 1.1,
    supportsFunctionCalling: true,
    supportsParallelToolUse: true,
    supportsStreaming: true
  },
  {
    id: 'deepseek-reasoner',
    displayName: 'DeepSeek R1',
    contextWindow: 64_000,
    maxOutputTokens: 8192,
    inputCostPerMTok: 0.55,
    outputCostPerMTok: 2.19,
    supportsFunctionCalling: false,
    supportsParallelToolUse: false,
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
        return {
          id: r.id,
          displayName: r.id,
          contextWindow: 32_000,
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
