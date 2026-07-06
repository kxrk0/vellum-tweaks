import { OpenAICompatibleProvider } from './openai-compatible';
import type { ModelMetadata } from './types';

/**
 * Groq — OpenAI-compatible inference at `api.groq.com/openai/v1`. The
 * standout pitch is throughput: their LPU stack runs Llama 3.3 70B at
 * 250+ tok/s. The free tier is generous (rate-limited but no card
 * required) so this is the right "try it" path for users who don't
 * want to pay yet.
 *
 * Live `/models` returns id + context_window. We enrich with capability
 * flags from a small static table; everything else falls through with
 * defaults.
 */

const STATIC_MODELS: ModelMetadata[] = [
  {
    id: 'llama-3.3-70b-versatile',
    displayName: 'Llama 3.3 70B',
    contextWindow: 128_000,
    inputCostPerMTok: 0,
    outputCostPerMTok: 0,
    supportsFunctionCalling: true,
    supportsParallelToolUse: true,
    supportsStreaming: true,
    maxOutputTokens: 8192,
    freeTier: true
  },
  {
    id: 'llama-3.1-70b-versatile',
    displayName: 'Llama 3.1 70B',
    contextWindow: 128_000,
    inputCostPerMTok: 0,
    outputCostPerMTok: 0,
    supportsFunctionCalling: true,
    supportsParallelToolUse: true,
    supportsStreaming: true,
    maxOutputTokens: 8192,
    freeTier: true
  },
  {
    id: 'llama-3.1-8b-instant',
    displayName: 'Llama 3.1 8B Instant',
    contextWindow: 128_000,
    inputCostPerMTok: 0,
    outputCostPerMTok: 0,
    supportsFunctionCalling: true,
    supportsParallelToolUse: true,
    supportsStreaming: true,
    maxOutputTokens: 8192,
    freeTier: true
  },
  {
    id: 'mixtral-8x7b-32768',
    displayName: 'Mixtral 8x7B',
    contextWindow: 32_768,
    inputCostPerMTok: 0,
    outputCostPerMTok: 0,
    supportsFunctionCalling: true,
    supportsParallelToolUse: true,
    supportsStreaming: true,
    maxOutputTokens: 8192,
    freeTier: true
  },
  {
    id: 'deepseek-r1-distill-llama-70b',
    displayName: 'DeepSeek R1 Distill 70B',
    contextWindow: 128_000,
    inputCostPerMTok: 0,
    outputCostPerMTok: 0,
    supportsFunctionCalling: false,
    supportsParallelToolUse: false,
    supportsStreaming: true,
    supportsExtendedThinking: true,
    maxOutputTokens: 8192,
    freeTier: true
  },
  {
    id: 'qwen-2.5-32b',
    displayName: 'Qwen 2.5 32B',
    contextWindow: 128_000,
    inputCostPerMTok: 0,
    outputCostPerMTok: 0,
    supportsFunctionCalling: true,
    supportsParallelToolUse: true,
    supportsStreaming: true,
    maxOutputTokens: 8192,
    freeTier: true
  }
];

export class GroqProvider extends OpenAICompatibleProvider {
  constructor() {
    super({
      id: 'groq',
      displayName: 'Groq',
      baseURL: 'https://api.groq.com/openai/v1',
      staticModels: STATIC_MODELS,
      mapModel: (raw) => {
        if (!raw || typeof raw !== 'object') return null;
        const r = raw as {
          id?: string;
          context_window?: number;
          owned_by?: string;
          active?: boolean;
        };
        if (!r.id) return null;
        if (r.active === false) return null;
        const known = STATIC_MODELS.find((m) => m.id === r.id);
        if (known) return known;
        // Heuristic: Groq exposes some embedding / whisper models too.
        // Skip anything that doesn't look like an LLM chat model.
        const lower = r.id.toLowerCase();
        if (lower.includes('whisper') || lower.includes('guard')) return null;
        return {
          id: r.id,
          displayName: r.id,
          contextWindow: r.context_window ?? 8192,
          inputCostPerMTok: 0,
          outputCostPerMTok: 0,
          // Llama 3.x and Qwen 2.5 support tool use; older Mixtral too.
          // Default to true and let the user discover edge cases.
          supportsFunctionCalling: true,
          supportsParallelToolUse: true,
          supportsStreaming: true,
          freeTier: true
        };
      }
    });
  }
}
