import type { EmbeddingProvider } from './types';

const DEFAULT_OLLAMA_URL = 'http://localhost:11434';
const DEFAULT_MODEL = 'nomic-embed-text';

interface OllamaEmbedResponse {
  embedding: number[];
}

/**
 * Ollama local embedder — calls the /api/embeddings endpoint.
 * Processes one text at a time (Ollama's endpoint is single-text).
 */
export class OllamaEmbedder implements EmbeddingProvider {
  readonly id = 'ollama';
  readonly displayName: string;
  readonly modelId: string;
  readonly dimensions = 768; // nomic-embed-text default; actual dim depends on model
  readonly batchSize = 1; // Ollama endpoint is single-input

  private readonly baseUrl: string;

  constructor(modelId: string = DEFAULT_MODEL, baseUrl: string = DEFAULT_OLLAMA_URL) {
    this.modelId = modelId;
    this.displayName = `Ollama ${modelId}`;
    this.baseUrl = baseUrl.replace(/\/$/, '');
  }

  async embed(texts: string[]): Promise<Float32Array[]> {
    const results: Float32Array[] = [];
    for (const text of texts) {
      const response = await fetch(`${this.baseUrl}/api/embeddings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: this.modelId, prompt: text })
      });

      if (!response.ok) {
        const body = await response.text().catch(() => '(no body)');
        throw new Error(`Ollama API error ${response.status}: ${body}`);
      }

      const json = (await response.json()) as OllamaEmbedResponse;
      results.push(new Float32Array(json.embedding));
    }
    return results;
  }
}
