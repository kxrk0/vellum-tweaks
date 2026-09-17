/**
 * EmbeddingProvider — common contract for all embedding backends.
 * Each provider wraps a specific model and handles batching internally.
 */
export interface EmbeddingProvider {
  readonly id: string;
  readonly displayName: string;
  readonly modelId: string;
  readonly dimensions: number;

  /**
   * Embed a batch of texts. Returns one Float32Array per input text.
   *
   * `signal` is the caller's own cancellation — the agent's abort, or the
   * indexing pipeline's. Every implementation ALSO applies its own deadline
   * (see `embedSignal`), so a caller with no signal to give still cannot be
   * hung by a provider that never answers.
   */
  embed(texts: string[], signal?: AbortSignal): Promise<Float32Array[]>;

  /** Hint at the maximum batch size for this provider. */
  readonly batchSize: number;
}
