import type { Provider, ProviderId } from './types';
import { AnthropicProvider } from './anthropic';
import { OpenAIProvider } from './openai';
import { GoogleProvider } from './google';
import { OpenRouterProvider } from './openrouter';
import { GroqProvider } from './groq';
import { DeepSeekProvider } from './deepseek';
import { OllamaProvider } from './ollama';

/**
 * Provider registry. All six providers from the supported list ship
 * here on day 1 — Anthropic native (extended thinking + caching),
 * Google Gemini (free Flash tier), Groq (Llama 3.3 free, blazing
 * fast), DeepSeek-direct (cheapest paid path), OpenRouter gateway
 * (one key for dozens of models including more free tiers), and
 * OpenAI direct (GPT-4o / o1 / o3-mini).
 *
 * Five of the six speak the OpenAI Chat Completions wire format and
 * share the `OpenAICompatibleProvider` base; only Anthropic has its
 * own SDK because we want native extended-thinking signature
 * round-trips and prompt caching, neither of which OpenAI-compat
 * exposes.
 */

const ALL: Provider[] = [
  new AnthropicProvider(),
  new OpenAIProvider(),
  new GoogleProvider(),
  new OpenRouterProvider(),
  new GroqProvider(),
  new DeepSeekProvider(),
  new OllamaProvider(),
];

export function getProvider(id: ProviderId): Provider | undefined {
  return ALL.find((p) => p.id === id);
}

export function listProviders(): Provider[] {
  return ALL.slice();
}
