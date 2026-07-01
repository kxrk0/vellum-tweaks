import type { ProviderId } from './types';

/**
 * UI-side provider catalog. Mirror of what the extension host knows
 * about — we keep this duplicated rather than importing because the
 * webview build is sealed off from the extension host.
 *
 * Free-tier flag drives the "Free" pill in onboarding + settings.
 */

export interface ProviderEntry {
  id: ProviderId;
  label: string;
  tagline: string;
  free: boolean;
  /** Direct link to where the user can grab a key. */
  keyUrl: string;
  /** Default model id we set after the user pastes a key. */
  defaultModel: string;
}

export const PROVIDERS: ProviderEntry[] = [
  {
    id: 'anthropic',
    label: 'Anthropic',
    tagline: 'Claude Sonnet 4.6 · best for coding',
    free: false,
    keyUrl: 'https://console.anthropic.com/settings/keys',
    defaultModel: 'claude-sonnet-4-6'
  },
  {
    id: 'openai',
    label: 'OpenAI',
    tagline: 'GPT-4o · broad capability',
    free: false,
    keyUrl: 'https://platform.openai.com/api-keys',
    defaultModel: 'gpt-4o-mini'
  },
  {
    id: 'google',
    label: 'Google AI Studio',
    tagline: 'Gemini 2.5 Flash · free tier',
    free: true,
    keyUrl: 'https://aistudio.google.com/apikey',
    // Seed value only — Google ships no static catalogue (live
    // `/v1beta/models` fetch replaces this once it lands). Kept current
    // so onboarding's first request doesn't hit a near-deprecated model.
    defaultModel: 'gemini-2.5-flash'
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    tagline: 'Gateway · free DeepSeek R1 + Llama 3.3',
    free: true,
    keyUrl: 'https://openrouter.ai/keys',
    defaultModel: 'deepseek/deepseek-r1:free'
  },
  {
    id: 'groq',
    label: 'Groq',
    tagline: 'Llama 3.3 70B · ultra-fast free tier',
    free: true,
    keyUrl: 'https://console.groq.com/keys',
    defaultModel: 'llama-3.3-70b-versatile'
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    tagline: 'DeepSeek-Chat · trial credits',
    free: true,
    keyUrl: 'https://platform.deepseek.com/api_keys',
    defaultModel: 'deepseek-chat'
  },
  {
    id: 'ollama',
    label: 'Ollama Cloud',
    tagline: 'GPT-OSS · DeepSeek V3.1 · Qwen3 Coder · cloud-hosted, free tier',
    free: true,
    keyUrl: 'https://ollama.com/settings/keys',
    defaultModel: 'gpt-oss:120b-cloud'
  }
];

export function getProviderEntry(id: ProviderId): ProviderEntry | undefined {
  return PROVIDERS.find((p) => p.id === id);
}
