import { embedSignal } from './deadline';
import type { EmbeddingProvider } from './types';

const VOYAGE_API_URL = 'https://api.voyageai.com/v1/embeddings';

interface VoyageResponse {
  data: { embedding: number[]; index: number }[];
}

/**
 * Voyage AI voyage-code-2 embedder.
 * Optimised for code; 1536-dim, batches up to 128 texts.
 */
export class VoyageEmbedder implements EmbeddingProvider {
  readonly id = 'voyage';
  readonly displayName = 'Voyage AI voyage-code-2';
  readonly modelId = 'voyage-code-2';
  readonly dimensions = 1536;
  readonly batchSize = 128;

  constructor(private readonly apiKey: string) {}

  async embed(texts: string[], signal?: AbortSignal): Promise<Float32Array[]> {
    const response = await fetch(VOYAGE_API_URL, {
      signal: embedSignal(signal),
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ model: this.modelId, input: texts })
    });

    if (!response.ok) {
      const body = await response.text().catch(() => '(no body)');
      throw new Error(`Voyage API error ${response.status}: ${body}`);
    }

    const json = (await response.json()) as VoyageResponse;
    // Sort by index to maintain input order — Voyage may reorder.
    const sorted = json.data.slice().sort((a, b) => a.index - b.index);
    return sorted.map((d) => new Float32Array(d.embedding));
  }
}
