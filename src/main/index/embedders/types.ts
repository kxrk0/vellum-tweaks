/**
 * EmbeddingProvider — common contract for all embedding backends.
 * Each provider wraps a specific model and handles batching internally.
 */
export interface EmbeddingProvider {
  readonly id: string;
  readonly displayName: string;
  readonly modelId: string;
  readonly dimensions: number;

  /** Embed a batch of texts. Returns one Float32Array per input text. */
  embed(texts: string[]): Promise<Float32Array[]>;

  /** Hint at the maximum batch size for this provider. */
  readonly batchSize: number;
}
