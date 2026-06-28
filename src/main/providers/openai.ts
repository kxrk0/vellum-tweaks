import { OpenAICompatibleProvider } from './openai-compatible';
import type { ModelMetadata } from './types';

/**
 * OpenAI direct provider — `api.openai.com`. Pricing pulled from the
 * public catalogue at the time of writing; the live `/models` endpoint
 * doesn't return cost info so the static catalogue is what surfaces in
 * the picker for cost/context fields. Live fetch is still useful: it
 * tells us which models the user's account is authorised to call.
 */

const STATIC_MODELS: ModelMetadata[] = [
  {
    id: 'gpt-4o',
    displayName: 'GPT-4o',
    contextWindow: 128_000,
    inputCostPerMTok: 2.5,
    outputCostPerMTok: 10,
    supportsFunctionCalling: true,
    supportsParallelToolUse: true,
    supportsStreaming: true
  },
  {
    id: 'gpt-4o-mini',
    displayName: 'GPT-4o mini',
    contextWindow: 128_000,
    inputCostPerMTok: 0.15,
    outputCostPerMTok: 0.6,
    supportsFunctionCalling: true,
    supportsParallelToolUse: true,
    supportsStreaming: true
  },
  {
    id: 'gpt-4.1',
    displayName: 'GPT-4.1',
    contextWindow: 1_000_000,
    inputCostPerMTok: 2,
    outputCostPerMTok: 8,
    supportsFunctionCalling: true,
    supportsParallelToolUse: true,
    supportsStreaming: true
  },
  {
    id: 'gpt-4.1-mini',
    displayName: 'GPT-4.1 mini',
    contextWindow: 1_000_000,
    inputCostPerMTok: 0.4,
    outputCostPerMTok: 1.6,
    supportsFunctionCalling: true,
    supportsParallelToolUse: true,
    supportsStreaming: true
  },
  {
    id: 'o1',
    displayName: 'o1',
    contextWindow: 200_000,
    inputCostPerMTok: 15,
    outputCostPerMTok: 60,
    supportsFunctionCalling: true,
    supportsParallelToolUse: false,
    supportsStreaming: true,
    supportsExtendedThinking: true
  },
  {
    id: 'o3-mini',
    displayName: 'o3-mini',
    contextWindow: 200_000,
    inputCostPerMTok: 1.1,
    outputCostPerMTok: 4.4,
    supportsFunctionCalling: true,
    supportsParallelToolUse: false,
    supportsStreaming: true,
    supportsExtendedThinking: true
  }
];

export class OpenAIProvider extends OpenAICompatibleProvider {
  constructor() {
    super({
      id: 'openai',
      displayName: 'OpenAI',
      baseURL: 'https://api.openai.com/v1',
      staticModels: STATIC_MODELS,
      // We enrich the live response with pricing from the static table
      // because OpenAI's `/v1/models` endpoint doesn't return cost data.
      mapModel: (raw) => {
        if (!raw || typeof raw !== 'object') return null;
        const r = raw as { id?: string };
        if (!r.id) return null;
        const known = STATIC_MODELS.find((m) => m.id === r.id);
        if (known) return known;
        // Hide non-chat completions — the `/v1/models` list includes a
        // pile of TTS / embedding / DALL-E entries that would clutter
        // the picker. Default filter drops most by name; here we also
        // require ids that look like chat models.
        if (
          !r.id.startsWith('gpt-') &&
          !r.id.startsWith('o1') &&
          !r.id.startsWith('o3') &&
          !r.id.startsWith('chatgpt')
        ) {
          return null;
        }
        return {
          id: r.id,
          displayName: r.id,
          contextWindow: 128_000,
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
