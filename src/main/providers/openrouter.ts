import { OpenAICompatibleProvider } from './openai-compatible';
import { probeSignal } from './probe';
import type { ModelMetadata } from './types';
import { SITE_URL, APP_TITLE } from '@shared/brand';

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
        'HTTP-Referer': SITE_URL,
        'X-Title': APP_TITLE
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

  // The base probe hits `/models`, but OpenRouter serves that endpoint
  // unauthenticated — so a bogus key sailed through as "valid". `/auth/key`
  // requires the key and 401s on a bad one, which is what we actually want.
  override async validateKey(apiKey: string): Promise<{ valid: boolean; error?: string }> {
    if (!apiKey.trim()) return { valid: false, error: 'Empty API key' };
    try {
      const res = await fetch('https://openrouter.ai/api/v1/auth/key', {
        signal: probeSignal(),
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'HTTP-Referer': SITE_URL,
          'X-Title': APP_TITLE
        }
      });
      if (res.ok) return { valid: true };
      if (res.status === 401 || res.status === 403) return { valid: false, error: 'Invalid API key' };
      return { valid: false, error: `Provider returned HTTP ${res.status}` };
    } catch (e) {
      return { valid: false, error: e instanceof Error ? e.message : 'Network error' };
    }
  }
}
