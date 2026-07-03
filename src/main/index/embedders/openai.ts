import OpenAI from 'openai';
import { nativeFetch } from '../../providers/native-fetch';
import type { EmbeddingProvider } from './types';

/**
 * OpenAI text-embedding-3-small embedder.
 * Batches up to 100 texts per API call.
 */
export class OpenAIEmbedder implements EmbeddingProvider {
  readonly id = 'openai';
  readonly displayName = 'OpenAI text-embedding-3-small';
  readonly modelId = 'text-embedding-3-small';
  readonly dimensions = 1536;
  readonly batchSize = 100;

  constructor(private readonly apiKey: string) {}

  async embed(texts: string[]): Promise<Float32Array[]> {
    const client = new OpenAI({ apiKey: this.apiKey, fetch: nativeFetch });
    const res = await client.embeddings.create({
      model: this.modelId,
      input: texts
    });
    return res.data.map((d) => new Float32Array(d.embedding));
  }
}
