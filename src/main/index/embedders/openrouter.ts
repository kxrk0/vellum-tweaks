import OpenAI from 'openai';
import { nativeFetch } from '../../providers/native-fetch';
import { embedSignal } from './deadline';
import type { EmbeddingProvider } from './types';

export const OPENROUTER_EMBED_URL = 'https://openrouter.ai/api/v1';

/** OpenAI's small model through OpenRouter — 1536 dims, the cheapest slot
 *  that is a real semantic model. The id is namespaced the OpenRouter way. */
export const OPENROUTER_EMBED_MODEL = 'openai/text-embedding-3-small';

/**
 * OpenRouter embedder.
 *
 * Measured across 486 requests this setup is 100% Ollama Cloud + OpenRouter
 * and zero OpenAI, and Ollama Cloud refuses `/api/embed` — so the only
 * embedding this user could get was the in-process lexical hash, whose cosine
 * says "shares words". OpenRouter has served `/api/v1/embeddings` in OpenAI's
 * schema since 2025 (docs: openrouter.ai/docs/api_reference/embeddings), which
 * makes the key already on this machine a real semantic index: `search_code`
 * finds `verifySession` for "where is auth checked", and auto-context can
 * turn back on.
 *
 * The OpenAI SDK speaks the schema; only the base URL and the model id differ.
 */
export class OpenRouterEmbedder implements EmbeddingProvider {
  readonly id = 'openrouter';
  readonly displayName: string;
  readonly modelId: string;
  readonly dimensions = 1536;
  readonly batchSize = 100;

  constructor(
    private readonly apiKey: string,
    modelId: string = OPENROUTER_EMBED_MODEL
  ) {
    this.modelId = modelId;
    this.displayName = `OpenRouter ${modelId}`;
  }

  async embed(texts: string[], signal?: AbortSignal): Promise<Float32Array[]> {
    const client = new OpenAI({
      apiKey: this.apiKey,
      baseURL: OPENROUTER_EMBED_URL,
      fetch: nativeFetch,
    });
    const res = await client.embeddings.create(
      {
        model: this.modelId,
        input: texts,
        encoding_format: 'float',
      },
      { signal: embedSignal(signal) }
    );
    if (res.data.length !== texts.length) {
      throw new Error(`OpenRouter returned ${res.data.length} embeddings for ${texts.length} inputs`);
    }
    // The schema orders by `index`; a router that batches across providers
    // is exactly the kind of thing that might not.
    const ordered = [...res.data].sort((a, b) => a.index - b.index);
    return ordered.map((d) => new Float32Array(d.embedding));
  }
}
