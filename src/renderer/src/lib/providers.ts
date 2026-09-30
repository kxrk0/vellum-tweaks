import type { TranslationKey } from '@/i18n';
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
  /** What it is and what it costs, in the reader's language. */
  tagline: TranslationKey;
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
    tagline: 'provtab.tagline.anthropic',
    free: false,
    keyUrl: 'https://console.anthropic.com/settings/keys',
    defaultModel: 'claude-sonnet-4-6'
  },
  {
    id: 'openai',
    label: 'OpenAI',
    tagline: 'provtab.tagline.openai',
    free: false,
    keyUrl: 'https://platform.openai.com/api-keys',
    defaultModel: 'gpt-4o-mini'
  },
  {
    id: 'google',
    label: 'Google AI Studio',
    tagline: 'provtab.tagline.google',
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
    tagline: 'provtab.tagline.openrouter',
    free: true,
    keyUrl: 'https://openrouter.ai/keys',
    defaultModel: 'deepseek/deepseek-r1:free'
  },
  {
    id: 'groq',
    label: 'Groq',
    tagline: 'provtab.tagline.groq',
    free: true,
    keyUrl: 'https://console.groq.com/keys',
    defaultModel: 'llama-3.3-70b-versatile'
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    tagline: 'provtab.tagline.deepseek',
    free: true,
    keyUrl: 'https://platform.deepseek.com/api_keys',
    defaultModel: 'deepseek-chat'
  },
  {
    id: 'ollama',
    label: 'Ollama Cloud',
    tagline: 'provtab.tagline.ollama',
    free: true,
    keyUrl: 'https://ollama.com/settings/keys',
    defaultModel: 'gpt-oss:120b-cloud'
  }
];
