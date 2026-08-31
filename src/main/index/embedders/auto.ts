import type { EmbedderConfig } from '@shared/types';
import type { SecretStore } from '../../secrets';

/**
 * Pick an embedder from the providers the user actually configured.
 *
 * `DEFAULT_EMBEDDER` was `{ provider: 'openai' }`, and `createEmbedder` throws
 * without an API key — so on a machine with no OpenAI key the pipeline started
 * with no embedder and `search_code` reported itself unavailable on every call,
 * forever, unless the user found Settings → Index and configured one by hand.
 *
 * That is worse than not having the tool. `search_code` costs ~197 tokens of
 * definition on EVERY request, `search_files` names it as the way out when a
 * pattern finds nothing, the reliability hints name it when search_files gets
 * flaky, and the `explore` subagent carries it. Every one of those paths led to
 * a wall on a setup that had never touched OpenAI — which, measured across 472
 * requests, is exactly this one: 100% Ollama and OpenRouter, zero OpenAI.
 *
 * Order is by directness, not by quality: a dedicated embedding vendor first,
 * then a general provider that also serves embeddings, then a local daemon.
 * Nothing here probes the network — a wrong guess surfaces as a clear error on
 * first use, which is recoverable, while a boot that waits on three timeouts
 * is not.
 */

/** Ollama's managed endpoint — OpenAI-compatible, bearer-authenticated. */
export const OLLAMA_CLOUD_URL = 'https://ollama.com/v1';

/** Small, current, and Matryoshka-capable; Ollama's own default suggestion. */
export const OLLAMA_EMBED_MODEL = 'embeddinggemma';

export async function resolveDefaultEmbedder(
  secrets: SecretStore
): Promise<EmbedderConfig | null> {
  const key = async (p: Parameters<SecretStore['getApiKey']>[0]): Promise<string | null> => {
    try {
      return await secrets.getApiKey(p);
    } catch {
      return null;
    }
  };

  const openai = await key('openai');
  if (openai) return { provider: 'openai', apiKey: openai };

  const ollama = await key('ollama');
  if (ollama) {
    return {
      provider: 'ollama',
      apiKey: ollama,
      ollamaUrl: OLLAMA_CLOUD_URL,
      modelId: OLLAMA_EMBED_MODEL,
    };
  }

  // A local daemon needs no key, so there is nothing to detect here — offering
  // it unconditionally would hand every keyless machine an embedder that fails
  // on first use. It stays available in Settings for anyone actually running
  // one; `null` means search_code will say plainly that nobody is configured.
  return null;
}
