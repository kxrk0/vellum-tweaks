import type { EmbedderConfig } from '@shared/types';
import type { EmbeddingProvider } from './types';
import { OpenAIEmbedder } from './openai';
import { OpenRouterEmbedder } from './openrouter';
import { VoyageEmbedder } from './voyage';
import { OllamaEmbedder } from './ollama';
import { LocalHashEmbedder } from './local';

export type { EmbedderConfig };

export const DEFAULT_EMBEDDER: EmbedderConfig = { provider: 'openai' };

/**
 * Instantiate the EmbeddingProvider described by `config`.
 * Throws if a required API key is missing.
 */
export function createEmbedder(config: EmbedderConfig): EmbeddingProvider {
  switch (config.provider) {
    case 'openai': {
      if (!config.apiKey) throw new Error('OpenAI embedder requires an apiKey');
      return new OpenAIEmbedder(config.apiKey);
    }
    case 'openrouter': {
      if (!config.apiKey) throw new Error('OpenRouter embedder requires an apiKey');
      return new OpenRouterEmbedder(config.apiKey, config.modelId);
    }
    case 'voyage': {
      if (!config.apiKey) throw new Error('Voyage embedder requires an apiKey');
      return new VoyageEmbedder(config.apiKey);
    }
    case 'local':
      return new LocalHashEmbedder();
    case 'ollama': {
      // apiKey present → the managed endpoint; absent → a local daemon.
      return new OllamaEmbedder(config.modelId, config.ollamaUrl, config.apiKey);
    }
  }
}
