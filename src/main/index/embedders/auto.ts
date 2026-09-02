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
): Promise<EmbedderConfig> {
  const key = async (p: Parameters<SecretStore['getApiKey']>[0]): Promise<string | null> => {
    try {
      return await secrets.getApiKey(p);
    } catch {
      return null;
    }
  };

  const openai = await key('openai');
  if (openai) return { provider: 'openai', apiKey: openai };

  // The same model through OpenRouter, for the key this machine actually has.
  const openrouter = await key('openrouter');
  if (openrouter) return { provider: 'openrouter', apiKey: openrouter };

  // Ollama Cloud is NOT a candidate. Probed with a valid key on 2026-09-02:
  // `/v1/models` answers 200 and `/api/embed` answers 401 for every embedding
  // model — the account can chat there and cannot embed. It stays in Settings
  // for anyone whose plan differs.
  //
  // The floor is the in-process hashing embedder: lexical, keyless, always
  // there. search_code used to say "nobody is configured" on every keyless
  // machine, which is this one; now it answers, and a semantic model is an
  // upgrade rather than a precondition.
  return { provider: 'local' };
}
