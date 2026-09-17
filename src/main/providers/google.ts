import { OpenAICompatibleProvider } from './openai-compatible';
import { probeSignal } from './probe';
import type { ModelMetadata } from './types';
import { logger } from '../core/logger';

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

/**
 * Published Gemini API prices, USD per million tokens, and which tiers Google
 * actually gives away.
 *
 * Everything used to be FREE in the picker, because the flag was a guess off
 * the id: anything containing `flash`, `-exp` or `learnlm`. That is wrong in
 * both directions — it calls a paid 2.5 Flash free, and with Google's 3.x
 * naming it labelled every model in the list free (user screenshot
 * 2026-09-14). Prices are a fact about a product, so they are stated, and
 * where this table does not know a model it says so rather than inventing a
 * number.
 *
 * Keys match by longest prefix, so `gemini-2.5-flash-preview-09-2026` reads as
 * `gemini-2.5-flash` — Google appends dates and `-latest` freely, and the
 * price does not change with them. A `-lite` key must therefore be listed
 * before the family it belongs to.
 */
interface GooglePrice {
  input: number;
  output: number;
  /** The Gemini API's own free tier — not the consumer Gemini subscription. */
  free: boolean;
}

const GOOGLE_PRICES: Array<[string, GooglePrice]> = [
  ['gemini-2.5-flash-lite', { input: 0.1, output: 0.4, free: true }],
  ['gemini-2.5-flash', { input: 0.3, output: 2.5, free: true }],
  ['gemini-2.5-pro', { input: 1.25, output: 10, free: false }],
  ['gemini-2.0-flash-lite', { input: 0.075, output: 0.3, free: true }],
  ['gemini-2.0-flash', { input: 0.1, output: 0.4, free: true }],
  ['gemini-1.5-flash-8b', { input: 0.0375, output: 0.15, free: true }],
  ['gemini-1.5-flash', { input: 0.075, output: 0.3, free: true }],
  ['gemini-1.5-pro', { input: 1.25, output: 5, free: false }],
];

export function googlePriceFor(id: string): GooglePrice | null {
  const lower = id.toLowerCase();
  let best: GooglePrice | null = null;
  let bestLen = 0;
  for (const [prefix, price] of GOOGLE_PRICES) {
    if (lower.startsWith(prefix) && prefix.length > bestLen) {
      best = price;
      bestLen = prefix.length;
    }
  }
  return best;
}

/**
 * The catalogue when the live one cannot be had.
 *
 * There was none, on the reasoning that Google's ids move and a stale table is
 * worse than none. What "none" actually produces is a provider with a key, a
 * green dot beside its name and an empty list reading "No matches" — no id, no
 * reason, nothing to do (user screenshot 2026-09-14, a paid key). An empty
 * list is not the honest answer; it is the absence of one.
 *
 * These five are the current generally-available chat models. They are a
 * floor, not the catalogue: a successful live fetch replaces them entirely.
 */
const GOOGLE_FALLBACK_MODELS: ModelMetadata[] = [
  ['gemini-2.5-pro', 'Gemini 2.5 Pro'],
  ['gemini-2.5-flash', 'Gemini 2.5 Flash'],
  ['gemini-2.5-flash-lite', 'Gemini 2.5 Flash Lite'],
  ['gemini-2.0-flash', 'Gemini 2.0 Flash'],
  ['gemini-2.0-flash-lite', 'Gemini 2.0 Flash Lite'],
].map(([id, displayName]) => {
  const price = googlePriceFor(id!);
  return {
    id: id!,
    displayName: displayName!,
    contextWindow: 1_048_576,
    inputCostPerMTok: price ? price.input : Number.NaN,
    outputCostPerMTok: price ? price.output : Number.NaN,
    supportsFunctionCalling: true,
    supportsParallelToolUse: true,
    supportsStreaming: true,
    supportsExtendedThinking: false,
    supportsVision: true,
    freeTier: price ? price.free : false,
  };
});

export class GoogleProvider extends OpenAICompatibleProvider {
  constructor() {
    super({
      id: 'google',
      displayName: 'Google',
      baseURL: 'https://generativelanguage.googleapis.com/v1beta/openai',
      // A floor, not a catalogue — see GOOGLE_FALLBACK_MODELS. The live fetch
      // below replaces it whenever it succeeds.
      staticModels: GOOGLE_FALLBACK_MODELS,
      // Disable the base class fetch; we override below with the
      // native endpoint that actually accepts API key auth.
      modelsEndpoint: null,
      // Not in Google's documented compatibility surface.
      parallelToolCallsFlag: false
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
      const res = await fetch(url, { signal: probeSignal() });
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
      // EVERY page. The endpoint returns 50 at a time and Google's list is far
      // longer than that — embeddings, Gemma, Imagen, Veo and the retired
      // generations all share it — so a single page can be spent entirely on
      // models this app cannot chat with, and the filter below then yields
      // nothing at all.
      const models: GoogleNativeModel[] = [];
      let pageToken = '';
      for (let page = 0; page < 10; page += 1) {
        const url =
          `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}` +
          `&pageSize=200${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`;
        // Each page gets its own deadline: ten pages behind one would be
        // ten times the wait the number promises.
        const res = await fetch(url, { signal: probeSignal() });
        if (!res.ok) {
          // The reason, not just the absence. Google answers a bad key, a
          // disabled API or a restricted key with a sentence that says which.
          const detail = await res.text().catch(() => '');
          const message = (() => {
            try {
              return (JSON.parse(detail) as { error?: { message?: string } }).error?.message ?? '';
            } catch {
              return detail.slice(0, 200);
            }
          })();
          logger.warn(
            `Google model list failed: HTTP ${res.status}${message ? ` — ${message}` : ''}`
          );
          return [];
        }
        const json = (await res.json()) as { models?: GoogleNativeModel[]; nextPageToken?: string };
        models.push(...(json.models ?? []));
        pageToken = json.nextPageToken ?? '';
        if (!pageToken) break;
      }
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
      // Publish it: everything that CHOOSES a model (the fast path, the
      // max_tokens resolver) asks the provider what this key can call.
      if (mapped.length > 0) this.rememberLiveModels(mapped);
      return mapped;
    } catch (err) {
      logger.warn('Google model list failed:', err);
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
  // What it costs, or nothing at all. NaN is the honest value for a model this
  // table has never heard of: the picker prints a price only when the number
  // is finite, so an unpriced model shows no claim rather than "$0.00" or a
  // free pill it has not earned.
  const price = googlePriceFor(id);
  return {
    id,
    displayName: name,
    contextWindow: m.inputTokenLimit ?? 32_768,
    inputCostPerMTok: price ? price.input : Number.NaN,
    outputCostPerMTok: price ? price.output : Number.NaN,
    supportsFunctionCalling: supportsTools,
    supportsParallelToolUse: supportsTools,
    supportsStreaming: true,
    supportsExtendedThinking: isThinking,
    freeTier: price ? price.free : false
  };
}
