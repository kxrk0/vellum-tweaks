import { embedSignal } from './deadline';
import type { EmbeddingProvider } from './types';

const DEFAULT_OLLAMA_URL = 'http://localhost:11434';
const DEFAULT_MODEL = 'nomic-embed-text';

interface OllamaEmbedResponse {
  embedding: number[];
}

/**
 * Ollama embedder — local daemon or the managed cloud.
 *
 * The two speak different dialects and the difference is not cosmetic: a local
 * daemon answers the native `/api/embeddings` with `{embedding}` and needs no
 * auth, while ollama.com is OpenAI-compatible — `/v1/embeddings`, a bearer
 * token, `{data:[{embedding}]}`. This class used to know only the first, so a
 * user whose entire setup was Ollama Cloud had no embedder at all: the default
 * wanted an OpenAI key they did not have, and the one keyless alternative
 * pointed at a localhost daemon they were not running.
 *
 * An API key is what selects the dialect, because it is the thing that is only
 * ever present for the cloud.
 */
export class OllamaEmbedder implements EmbeddingProvider {
  readonly id = 'ollama';
  readonly displayName: string;
  readonly modelId: string;
  readonly dimensions = 768; // nomic-embed-text default; actual dim depends on model
  readonly batchSize: number;

  private readonly baseUrl: string;
  private readonly apiKey: string | undefined;

  constructor(
    modelId: string = DEFAULT_MODEL,
    baseUrl: string = DEFAULT_OLLAMA_URL,
    apiKey?: string
  ) {
    this.modelId = modelId;
    this.displayName = apiKey ? `Ollama Cloud ${modelId}` : `Ollama ${modelId}`;
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.apiKey = apiKey;
    // The native endpoint takes one prompt per call; the cloud takes an array.
    this.batchSize = apiKey ? 32 : 1;
  }

  async embed(texts: string[], signal?: AbortSignal): Promise<Float32Array[]> {
    return this.apiKey
      ? this.embedOpenAICompatible(texts, signal)
      : this.embedNative(texts, signal);
  }

  /** ollama.com — the native batch endpoint, bearer-authenticated.
   *  `/v1/embeddings` answers 404 there (measured 2026-09-02, the model
   *  reported it from inside a chat); `/api/embed` takes an array and answers
   *  `{embeddings}`. The base URL the settings carry is the `/v1` one the
   *  chat provider uses, so the origin is taken from it. */
  private async embedOpenAICompatible(
    texts: string[],
    signal?: AbortSignal
  ): Promise<Float32Array[]> {
    const origin = this.baseUrl.replace(/\/v1$/, '');
    const response = await fetch(`${origin}/api/embed`, {
      signal: embedSignal(signal),
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({ model: this.modelId, input: texts }),
    });
    if (!response.ok) {
      const body = await response.text().catch(() => '(no body)');
      // The status rides as a field, not only in the text: it is what
      // tells an empty account (402) from a bad request to the pipeline.
      throw Object.assign(new Error(`Ollama Cloud embeddings ${response.status}: ${body}`), {
        status: response.status,
      });
    }
    const json = (await response.json()) as { embeddings?: number[][] };
    const rows = json.embeddings ?? [];
    if (rows.length !== texts.length) {
      throw new Error(
        `Ollama Cloud returned ${rows.length} embeddings for ${texts.length} inputs`
      );
    }
    return rows.map((r) => Float32Array.from(r));
  }

  /** A local daemon — native endpoint, one text per call. */
  private async embedNative(
    texts: string[],
    signal?: AbortSignal
  ): Promise<Float32Array[]> {
    const results: Float32Array[] = [];
    for (const text of texts) {
      // Each text is its own request here, so each gets its own deadline —
      // a batch of 32 against a local daemon is 32 calls, not one.
      const response = await fetch(`${this.baseUrl}/api/embeddings`, {
        signal: embedSignal(signal),
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: this.modelId, prompt: text })
      });

      if (!response.ok) {
        const body = await response.text().catch(() => '(no body)');
        throw Object.assign(new Error(`Ollama API error ${response.status}: ${body}`), {
          status: response.status,
        });
      }
      const json = (await response.json()) as OllamaEmbedResponse;
      results.push(Float32Array.from(json.embedding ?? []));
    }
    return results;
  }
}
