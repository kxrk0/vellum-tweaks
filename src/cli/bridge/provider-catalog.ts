/**
 * provider-catalog — curated model lists per provider for the setup
 * wizard's model picker. Kept short — the "common 3-5" each provider
 * advertises. Power users can still pass a custom id via /model.
 */

import type { ProviderId } from '../types';

export type ProviderGroup = 'Popular' | 'Other';

export interface ProviderInfo {
  id: ProviderId;
  label: string;
  /** Env var name (empty for ollama). */
  envVar: string;
  /** Short helper shown under the input box. */
  hint: string;
  /** One-line description shown next to the label in the picker. */
  description: string;
  /** Picker grouping — "Popular" sits at the top, "Other" below. */
  group: ProviderGroup;
  models: string[];
}

export const PROVIDERS: ProviderInfo[] = [
  {
    id: 'anthropic',
    label: 'Anthropic',
    envVar: 'ANTHROPIC_API_KEY',
    hint: 'Keys at console.anthropic.com — sk-ant-…',
    description: '(API key)',
    group: 'Popular',
    models: ['claude-opus-4-7', 'claude-sonnet-4-6', 'claude-haiku-4-5-20251001'],
  },
  {
    id: 'openai',
    label: 'OpenAI',
    envVar: 'OPENAI_API_KEY',
    hint: 'Keys at platform.openai.com — sk-…',
    description: '(ChatGPT Plus/Pro or API key)',
    group: 'Popular',
    models: ['gpt-5', 'gpt-4.1', 'gpt-4o', 'gpt-4o-mini'],
  },
  {
    id: 'google',
    label: 'Google',
    envVar: 'GEMINI_API_KEY',
    hint: 'Keys at aistudio.google.com',
    description: '(Gemini API key)',
    group: 'Popular',
    models: ['gemini-2.5-pro', 'gemini-2.5-flash'],
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    envVar: 'OPENROUTER_API_KEY',
    hint: 'Keys at openrouter.ai — sk-or-…',
    description: '(multi-provider router)',
    group: 'Other',
    models: ['anthropic/claude-opus-4-7', 'openai/gpt-5', 'meta-llama/llama-3.3-70b'],
  },
  {
    id: 'groq',
    label: 'Groq',
    envVar: 'GROQ_API_KEY',
    hint: 'Keys at console.groq.com — gsk-…',
    description: '(fast inference)',
    group: 'Other',
    models: ['llama-3.3-70b-versatile', 'mixtral-8x7b'],
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    envVar: 'DEEPSEEK_API_KEY',
    hint: 'Keys at platform.deepseek.com — sk-…',
    description: '(API key)',
    group: 'Other',
    models: ['deepseek-chat', 'deepseek-coder'],
  },
  {
    id: 'ollama',
    label: 'Ollama',
    envVar: '',
    hint: 'Runs locally — http://localhost:11434 by default',
    description: '(local, no key)',
    group: 'Other',
    models: ['llama3.2', 'qwen2.5-coder', 'mistral'],
  },
];

export function getProviderInfo(id: ProviderId): ProviderInfo | undefined {
  return PROVIDERS.find((p) => p.id === id);
}
