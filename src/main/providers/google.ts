import { OpenAICompatibleProvider } from './openai-compatible';
import type { ModelMetadata } from './types';

/**
 * Google Gemini provider.
 *
 * Wire protocol uses Google's OpenAI-compat endpoint at
 * `generativelanguage.googleapis.com/v1beta/openai/` for streaming
 * chat completions. Listing models, however, goes through the *native*
 * REST API at `/v1beta/models?key=API_KEY`, because that endpoint
 * returns the actual catalogue available to the user's key — including
 * any preview/experimental models we'd otherwise have to keep
 * guessing at in a static table. (The OpenAI-compat layer's `/models`
 * endpoint requires OAuth and is not reachable with a plain API key.)
 *
 * We therefore override `fetchAvailableModels` to hit the native
 * endpoint and translate its richer payload to our canonical
 * ModelMetadata. The OpenAI-compat layer accepts the bare model id
 * (without the `models/` prefix Google uses internally) so we strip
 * that prefix on the way out.
 */

interface GoogleNativeModel {
  /** "models/gemini-1.5-flash" — we strip the prefix for the OpenAI
   *  compat layer's `model` parameter. */
  name: string;
  displayName?: string;
  description?: string;
  inputTokenLimit?: number;
  outputTokenLimit?: number;
  /** Tells us whether the model is usable for chat (generateContent),
   *  embeddings (embedContent), token counting only, etc. */
  supportedGenerationMethods?: string[];
}

export class GoogleProvider extends OpenAICompatibleProvider {
  constructor() {
    super({
      id: 'google',
      displayName: 'Google',
      baseURL: 'https://generativelanguage.googleapis.com/v1beta/openai',
      // No static catalog: model ids change too often and Google ships
      // experimental variants frequently. We live-fetch instead — and
      // when the fetch fails we surface an empty list rather than
      // recommending a hardcoded id that's likely already deprecated.
      staticModels: [],
      // Disable the base class fetch; we override below with the
      // native endpoint that actually accepts API key auth.
      modelsEndpoint: null
    });
  }

  // The base probe is disabled (modelsEndpoint: null) because Gemini keys the
  // request via a query param, not a Bearer header — so without this override
  // any string sailed through as "valid". Probe the native models endpoint;
  // a bad key returns 400 (API_KEY_INVALID) / 403.
  override async validateKey(apiKey: string): Promise<{ valid: boolean; error?: string }> {
    if (!apiKey.trim()) return { valid: false, error: 'Empty API key' };
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(url);
      if (res.ok) return { valid: true };
      if (res.status === 400 || res.status === 401 || res.status === 403) {
        return { valid: false, error: 'Invalid API key' };
      }
      return { valid: false, error: `Google returned HTTP ${res.status}` };
    } catch (e) {
      return { valid: false, error: e instanceof Error ? e.message : 'Network error' };
    }
  }

  override async fetchAvailableModels(apiKey: string): Promise<ModelMetadata[]> {
    if (!apiKey) return [];
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(url);
      if (!res.ok) return [];
      const json = (await res.json()) as { models?: GoogleNativeModel[] };
      const models = json.models ?? [];
      const mapped = models
        // Only chat-capable models. `generateContent` is the chat path;
        // models without it are embedding-only or deprecated.
        .filter((m) =>
          (m.supportedGenerationMethods ?? []).includes('generateContent')
        )
        .map(toMetadata)
        // Free-tier first (any "flash" model has a free quota), then
        // alphabetical by display name within each band.
        .sort((a, b) => {
          const aFree = a.freeTier ? 0 : 1;
          const bFree = b.freeTier ? 0 : 1;
          if (aFree !== bFree) return aFree - bFree;
          return a.displayName.localeCompare(b.displayName);
        });
      return mapped;
    } catch {
      return [];
    }
  }
}

function toMetadata(m: GoogleNativeModel): ModelMetadata {
  // The native API uses "models/<id>" naming; OpenAI-compat wants the
  // bare id. Strip on the way out.
  const id = m.name.startsWith('models/') ? m.name.slice('models/'.length) : m.name;
  const name = m.displayName ?? id;
  // Heuristic capability flags. Google doesn't expose
  // function-calling support per-model in this payload, so we infer:
  //   - "thinking" / "reasoning" / "exp-1206" reasoning models often
  //     don't support tool calling.
  //   - everything else (gemini-1.5-*, gemini-2.0-flash, gemini-pro)
  //     does.
  const lower = id.toLowerCase();
  const isThinking = lower.includes('thinking') || lower.includes('reasoning');
  const supportsTools = !isThinking;
  // Free tier on Google: gemini-1.5-flash, flash-8b, gemini-2.0-flash
  // and any -exp variant. Pro tiers are paid. We set the flag for
  // anything labelled flash/exp; users can verify with their actual
  // billing setup.
  const isFree =
    lower.includes('flash') ||
    lower.includes('-exp') ||
    lower.includes('learnlm');
  return {
    id,
    displayName: name,
    contextWindow: m.inputTokenLimit ?? 32_768,
    inputCostPerMTok: 0,
    outputCostPerMTok: 0,
    supportsFunctionCalling: supportsTools,
    supportsParallelToolUse: supportsTools,
    supportsStreaming: true,
    supportsExtendedThinking: isThinking,
    freeTier: isFree
  };
}
