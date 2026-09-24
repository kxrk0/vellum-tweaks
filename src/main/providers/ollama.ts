import { OpenAICompatibleProvider } from './openai-compatible';
import { probeSignal } from './probe';
import type { ModelMetadata } from './types';

/**
 * Ollama Cloud provider — OpenAI-compatible chat completions hosted at
 * `https://ollama.com/v1`. Ollama recently launched managed inference
 * for several large open-source models (gpt-oss 120B, deepseek-v3.1
 * 671B, qwen3-coder 480B, kimi-k2 1T, glm-4.6) that would otherwise be
 * impractical to run locally. Auth is a Bearer API key minted at
 * https://ollama.com/settings/keys.
 *
 * The wire format is the same OpenAI Chat Completions spec the rest of
 * our OpenAI-compat providers speak, so we lean on the shared base.
 * Cloud models are generally tagged with the `:cloud` suffix in their
 * id; the static catalog below mirrors what's currently advertised on
 * the Ollama Cloud landing page. Live `/v1/models` fetch fills in
 * anything we missed.
 *
 * Local Ollama installs (default `http://localhost:11434/v1`) are not
 * targeted by this provider class — we focus on the cloud catalog so
 * the user only needs an API key, not a long-running daemon. Wiring a
 * local endpoint would be a follow-up settings option.
 */

/**
 * Ollama Cloud reports no context length on `/v1/models`, so this is the
 * platform default rather than a per-model measurement. It is written once,
 * named, and used everywhere a real figure is unknown — a number invented per
 * model would read as knowledge we do not have.
 */
const PLATFORM_DEFAULT_CONTEXT = 131_000;

/**
 * Seed catalogue — the ids `https://ollama.com/v1/models` actually served when
 * this was last checked (2026-09-01).
 *
 * It had gone badly stale: four of the six entries here were RETIRED models
 * that answer HTTP 410 — `kimi-k2:1t` and `glm-4.6` since 2026-06-16,
 * `deepseek-v3.1:671b` and `qwen3-coder:480b` since 2026-07-15. An eval sweep
 * across the catalogue scored four of six models 0/5 with zero tool calls,
 * which is not a model failing a task; it is a request that was never made.
 * Meanwhile every model the user actually ran — gemma4, minimax, nemotron —
 * was absent, so each one fell through `getContextWindow` to a default.
 *
 * `listModels()` fetches the live list and is what a picker should show. This
 * array is the offline seed AND the metadata table (`provider.models` is
 * assigned from it once and never replaced), so it still has to be true.
 */
const STATIC_MODELS: ModelMetadata[] = [
  {
    id: 'gpt-oss:120b-cloud',
    displayName: 'GPT-OSS 120B (cloud)',
    contextWindow: 131_000,
    inputCostPerMTok: 0,
    outputCostPerMTok: 0,
    supportsFunctionCalling: true,
    supportsParallelToolUse: true,
    supportsStreaming: true,
    maxOutputTokens: 16384,
    freeTier: true,
  },
  {
    id: 'gpt-oss:20b-cloud',
    displayName: 'GPT-OSS 20B (cloud)',
    contextWindow: 131_000,
    inputCostPerMTok: 0,
    outputCostPerMTok: 0,
    supportsFunctionCalling: true,
    supportsParallelToolUse: true,
    supportsStreaming: true,
    maxOutputTokens: 16384,
    freeTier: true,
  },
  {
    id: 'gemma4:31b',
    displayName: 'Gemma 4 31B',
    contextWindow: PLATFORM_DEFAULT_CONTEXT,
    inputCostPerMTok: 0,
    outputCostPerMTok: 0,
    supportsFunctionCalling: true,
    supportsParallelToolUse: true,
    supportsStreaming: true,
    maxOutputTokens: 16384,
    freeTier: true,
  },
  {
    id: 'qwen3.5:397b',
    displayName: 'Qwen3.5 397B',
    contextWindow: PLATFORM_DEFAULT_CONTEXT,
    inputCostPerMTok: 0,
    outputCostPerMTok: 0,
    supportsFunctionCalling: true,
    supportsParallelToolUse: true,
    supportsStreaming: true,
    maxOutputTokens: 16384,
    freeTier: false,
  },
  {
    id: 'deepseek-v4-pro:0813',
    displayName: 'DeepSeek V4 Pro',
    contextWindow: PLATFORM_DEFAULT_CONTEXT,
    inputCostPerMTok: 0,
    outputCostPerMTok: 0,
    supportsFunctionCalling: true,
    supportsParallelToolUse: true,
    supportsStreaming: true,
    maxOutputTokens: 16384,
    freeTier: false,
  },
  {
    id: 'deepseek-v4-flash:0731',
    displayName: 'DeepSeek V4 Flash',
    contextWindow: PLATFORM_DEFAULT_CONTEXT,
    inputCostPerMTok: 0,
    outputCostPerMTok: 0,
    supportsFunctionCalling: true,
    supportsParallelToolUse: true,
    supportsStreaming: true,
    maxOutputTokens: 16384,
    freeTier: false,
  },
  {
    id: 'kimi-k3',
    displayName: 'Kimi K3',
    contextWindow: PLATFORM_DEFAULT_CONTEXT,
    inputCostPerMTok: 0,
    outputCostPerMTok: 0,
    supportsFunctionCalling: true,
    supportsParallelToolUse: true,
    supportsStreaming: true,
    maxOutputTokens: 16384,
    freeTier: false,
  },
  {
    id: 'kimi-k2.7-code',
    displayName: 'Kimi K2.7 Code',
    contextWindow: PLATFORM_DEFAULT_CONTEXT,
    inputCostPerMTok: 0,
    outputCostPerMTok: 0,
    supportsFunctionCalling: true,
    supportsParallelToolUse: true,
    supportsStreaming: true,
    maxOutputTokens: 16384,
    freeTier: false,
  },
  {
    id: 'glm-5.3',
    displayName: 'GLM-5.3',
    contextWindow: PLATFORM_DEFAULT_CONTEXT,
    inputCostPerMTok: 0,
    outputCostPerMTok: 0,
    supportsFunctionCalling: true,
    supportsParallelToolUse: true,
    supportsStreaming: true,
    maxOutputTokens: 16384,
    freeTier: false,
  },
  {
    id: 'glm-5.3-flash',
    displayName: 'GLM-5.3 Flash',
    contextWindow: PLATFORM_DEFAULT_CONTEXT,
    inputCostPerMTok: 0,
    outputCostPerMTok: 0,
    supportsFunctionCalling: true,
    supportsParallelToolUse: true,
    supportsStreaming: true,
    maxOutputTokens: 16384,
    freeTier: false,
  },
  {
    id: 'minimax-m3',
    displayName: 'MiniMax M3',
    contextWindow: PLATFORM_DEFAULT_CONTEXT,
    inputCostPerMTok: 0,
    outputCostPerMTok: 0,
    supportsFunctionCalling: true,
    supportsParallelToolUse: true,
    supportsStreaming: true,
    maxOutputTokens: 16384,
    freeTier: false,
  },
  {
    id: 'nemotron-3-super',
    displayName: 'Nemotron 3 Super',
    contextWindow: PLATFORM_DEFAULT_CONTEXT,
    inputCostPerMTok: 0,
    outputCostPerMTok: 0,
    supportsFunctionCalling: true,
    supportsParallelToolUse: true,
    supportsStreaming: true,
    maxOutputTokens: 16384,
    freeTier: false,
  },
  {
    id: 'mistral-large-3:675b',
    displayName: 'Mistral Large 3 675B',
    contextWindow: PLATFORM_DEFAULT_CONTEXT,
    inputCostPerMTok: 0,
    outputCostPerMTok: 0,
    supportsFunctionCalling: true,
    supportsParallelToolUse: true,
    supportsStreaming: true,
    maxOutputTokens: 16384,
    freeTier: false,
  },
];

export class OllamaProvider extends OpenAICompatibleProvider {
  constructor() {
    super({
      id: 'ollama',
      displayName: 'Ollama Cloud',
      baseURL: 'https://ollama.com/v1',
      modelsEndpoint: 'https://ollama.com/v1/models',
      staticModels: STATIC_MODELS,
      // Measured 2026-09-25 (shared/reasoning-effort.ts): gpt-oss honours it
      // with streaming and tools; a model that does not reason ignores it.
      effortParam: (effort) => ({ reasoning_effort: effort }),
      mapModel: (raw) => {
        if (!raw || typeof raw !== 'object') return null;
        const r = raw as { id?: string; created?: number; owned_by?: string };
        if (!r.id) return null;
        // Prefer a richer entry from the static catalog when available
        // — we know the real context window + tool-use story for those.
        const known = STATIC_MODELS.find((m) => m.id === r.id);
        if (known) return known;
        // Live entries we didn't pre-curate: assume the standard cloud
        // window (131k) and tool-use support; mark as free since every
        // Ollama Cloud model is currently included with the API key
        // (no per-token billing surfaces in the /v1/models payload).
        return {
          id: r.id,
          displayName: prettifyOllamaId(r.id),
          contextWindow: 131_000,
          inputCostPerMTok: 0,
          outputCostPerMTok: 0,
          supportsFunctionCalling: true,
          supportsParallelToolUse: true,
          supportsStreaming: true,
          freeTier: true,
        };
      },
    });
  }

  // ollama.com/v1/models answers unauthenticated, so the base `/models` probe
  // treats any string as valid. A chat-completions call is the cheapest
  // request that actually enforces the key — a bad one 401s before any
  // inference runs. Anything that isn't an auth rejection means the key was
  // accepted (a 400/404 just means the throwaway body was off, not the key).
  override async validateKey(apiKey: string): Promise<{ valid: boolean; error?: string }> {
    if (!apiKey.trim()) return { valid: false, error: 'Empty API key' };
    try {
      const res = await fetch('https://ollama.com/v1/chat/completions', {
        signal: probeSignal(),
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: STATIC_MODELS[0]?.id ?? 'gpt-oss:120b-cloud',
          messages: [{ role: 'user', content: 'hi' }],
          max_tokens: 1,
          stream: false
        })
      });
      if (res.status === 401 || res.status === 403) return { valid: false, error: 'Invalid API key' };
      return { valid: true };
    } catch (e) {
      return { valid: false, error: e instanceof Error ? e.message : 'Network error' };
    }
  }
}

/**
 * Turn `qwen3-coder:480b-cloud` into "Qwen3 Coder 480B (cloud)".
 * Ollama ids carry information in three slots separated by `:` and `-`;
 * the heuristic here just makes them legible in the model picker without
 * needing a per-id static entry.
 */
function prettifyOllamaId(id: string): string {
  const [base, tag] = id.split(':');
  if (!base) return id;
  const baseLabel = base
    .split('-')
    .map((part) => (/^\d/.test(part) ? part.toUpperCase() : capitalise(part)))
    .join(' ');
  if (!tag) return baseLabel;
  // tag like "480b-cloud" → "480B (cloud)"
  const segments = tag.split('-');
  const sizePart = segments[0];
  const trailing = segments.slice(1);
  const size = sizePart && /\d/.test(sizePart) ? sizePart.toUpperCase() : sizePart ?? '';
  const suffix = trailing.length > 0 ? ` (${trailing.join(' ')})` : '';
  return `${baseLabel}${size ? ` ${size}` : ''}${suffix}`;
}

function capitalise(s: string): string {
  if (!s) return s;
  return s.charAt(0).toUpperCase() + s.slice(1);
}
