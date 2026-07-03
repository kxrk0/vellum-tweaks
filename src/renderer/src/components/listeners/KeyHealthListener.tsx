import { useEffect } from 'react';
import { useChat } from '@/stores/chat';
import { t } from '@/i18n';
import type { ProviderId } from '@/lib/types';

/**
 * Surfaces provider-key auth failures that only show up mid-session.
 *
 * A key validates fine on save but can later be revoked, expire, or hit a
 * billing wall — the request then 401/403s and, without this, the run just dies
 * with a cryptic error. This listens to the agent event stream, recognises an
 * auth failure, clears the provider's "last validated" marker (so the Settings
 * card health reflects reality), and shows an actionable toast pointing at the
 * provider settings.
 */

const PROVIDER_LABEL: Record<ProviderId, string> = {
  anthropic: 'Anthropic',
  openai: 'OpenAI',
  google: 'Google',
  openrouter: 'OpenRouter',
  groq: 'Groq',
  deepseek: 'DeepSeek',
  ollama: 'Ollama',
};

const AUTH_ERROR = /\b401\b|\b403\b|unauthor|forbidden|authentication|(invalid|incorrect|expired|revoked)[^.]{0,16}api[\s_-]?key|api[\s_-]?key[^.]{0,16}(invalid|incorrect|expired|revoked)/i;

export function KeyHealthListener() {
  useEffect(() => {
    const off = window.api?.chat?.onAgentEvent?.((event) => {
      if (event.type !== 'error' || !event.message) return;
      if (!AUTH_ERROR.test(event.message)) return;
      const provider = useChat.getState().provider;
      try {
        localStorage.removeItem('vellum.provider.validated.' + provider);
      } catch {
        /* best-effort */
      }
      window.dispatchEvent(
        new CustomEvent('vlm:toast', {
          detail: {
            tone: 'error',
            message: t('provtab.keyRejected', { provider: PROVIDER_LABEL[provider] ?? provider }),
            action: {
              label: t('provtab.openSettings'),
              onClick: () =>
                window.dispatchEvent(
                  new CustomEvent('vlm:open-settings', { detail: { tab: 'providers' } })
                ),
            },
          },
        })
      );
    });
    return off;
  }, []);
  return null;
}
