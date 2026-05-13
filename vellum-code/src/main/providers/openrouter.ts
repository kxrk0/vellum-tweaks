import { OpenAICompatibleProvider } from './openai-compatible';
import type { ModelMetadata } from './types';

/**
 * OpenRouter provider — gateway to dozens of models behind a single
 * OpenAI-compatible API. A lot of the catalog is free-tier (DeepSeek
 * R1 free, Llama 3.3 70B free, Gemini Flash free, …), making this
 * the best zero-cost path for new users to actually run an agent.
 *
 * The shared `OpenAICompatibleProvider` base handles streaming and
 * the request/response translation. OpenRouter's only quirks are
 *   1. its `/models` endpoint returns a richer payload with pricing
 *      and `supported_parameters`, which we map in `mapModel`,
 *   2. it requires (well, recommends) two attribution headers we add
 *      via `defaultHeaders`.
 */

const STATIC_MODELS: ModelMetadata[] = [
  {
    id: 'deepseek/deepseek-r1:free',
    displayName: 'DeepSeek R1 (free)',
    contextWindow: 128_000,
    inputCostPerMTok: 0,
    outputCostPerMTok: 0,
    supportsFunctionCalling: false,
    supportsParallelToolUse: false,
    supportsStreaming: true,
    freeTier: true
  },
  {
    id: 'meta-llama/llama-3.3-70b-instruct:free',
    displayName: 'Llama 3.3 70B (free)',
    contextWindow: 131_000,
    inputCostPerMTok: 0,
    outputCostPerMTok: 0,
    supportsFunctionCalling: true,
    supportsParallelToolUse: true,
    supportsStreaming: true,
    freeTier: true
  },
  {
    id: 'google/gemini-2.0-flash-exp:free',
    displayName: 'Gemini 2.0 Flash (free)',
    contextWindow: 1_000_000,
    inputCostPerMTok: 0,
    outputCostPerMTok: 0,
    supportsFunctionCalling: true,
    supportsParallelToolUse: true,
    supportsStreaming: true,
    freeTier: true
  },
  {
    id: 'anthropic/claude-sonnet-4.5',
    displayName: 'Claude Sonnet 4.5 (paid)',
    contextWindow: 200_000,
    inputCostPerMTok: 3,
    outputCostPerMTok: 15,
    supportsFunctionCalling: true,
    supportsParallelToolUse: true,
    supportsStreaming: true
  }
];

export class OpenRouterProvider extends OpenAICompatibleProvider {
  constructor() {
    super({
      id: 'openrouter',
      displayName: 'OpenRouter',
      baseURL: 'https://openrouter.ai/api/v1',
      modelsEndpoint: 'https://openrouter.ai/api/v1/models',
      staticModels: STATIC_MODELS,
      defaultHeaders: {
        'HTTP-Referer': 'https://vellumtweaks.com',
        'X-Title': 'Vellum Code'
      },
      mapModel: (raw) => {
        if (!raw || typeof raw !== 'object') return null;
        const r = raw as {
          id?: string;
          name?: string;
          context_length?: number;
          pricing?: { prompt?: string; completion?: string };
          supported_parameters?: string[];
        };
        if (!r.id) return null;
        const inputUsd = parseFloat(r.pricing?.prompt ?? '0') * 1_000_000;
        const outputUsd = parseFloat(r.pricing?.completion ?? '0') * 1_000_000;
        const isFree = inputUsd === 0 && outputUsd === 0;
        const tools = r.supported_parameters?.includes('tools') ?? false;
        return {
          id: r.id,
          displayName: r.name ?? r.id,
          contextWindow: r.context_length ?? 8192,
          inputCostPerMTok: inputUsd,
          outputCostPerMTok: outputUsd,
          supportsFunctionCalling: tools,
          supportsParallelToolUse: tools,
          supportsStreaming: true,
          freeTier: isFree
        };
      }
    });
  }
}
