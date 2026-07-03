import { useState } from 'react';
import { Check } from 'lucide-react';
import { t } from '@/i18n';
import { cn } from '@/lib/cn';
import { PROVIDERS } from '@/lib/providers';
import type { ProviderId } from '@/lib/types';

interface Props {
  onNext: (keys: Partial<Record<ProviderId, string>>) => void;
  onBack: () => void;
}

const PROVIDER_DESCRIPTIONS: Record<string, string> = {
  anthropic: 'Claude Opus 4.7 · Sonnet 4.6',
  openai: 'GPT-5, o-series',
  google: 'Gemini 2.0 Flash, Pro',
  openrouter: 'Multi-model gateway',
  groq: 'Ultra-fast LPU inference',
  deepseek: 'DeepSeek-Chat, R1',
  ollama: 'GPT-OSS · Qwen3 · DeepSeek V3.1 cloud'
};

export function ProvidersStep({ onNext, onBack }: Props) {
  const [keys, setKeys] = useState<Partial<Record<ProviderId, string>>>({});
  const [expanded, setExpanded] = useState<ProviderId | null>('anthropic' as ProviderId);

  const hasAny = Object.values(keys).some((v) => v && v.trim().length > 0);

  function handleNext() {
    onNext(keys);
  }

  return (
    <div className="flex flex-col flex-1">
      <div className="animate-rise" style={{ animationDelay: '0ms' }}>
        <h2 className="vlm-onboarding-step-title">{t('onb.provTitle')}</h2>
        <p className="vlm-onboarding-step-subtitle">
          {t('onb.provSubtitle')}
        </p>
      </div>

      <div
        className="grid gap-3 mt-8 animate-rise"
        style={{
          gridTemplateColumns: 'repeat(3, 1fr)',
          animationDelay: '60ms'
        }}
      >
        {PROVIDERS.map((p) => {
          const val = keys[p.id] ?? '';
          const isFilled = val.trim().length > 0;
          const isOpen = expanded === p.id;

          return (
            <div
              key={p.id}
              className={cn(
                'vlm-onboarding-card flex flex-col gap-2.5',
                isOpen && 'is-active'
              )}
              onClick={() => setExpanded(isOpen ? null : p.id)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setExpanded(isOpen ? null : p.id);
                }
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13px] font-medium text-text-primary tracking-[-0.01em]">
                  {p.label}
                </span>
                <div className="flex items-center gap-1.5">
                  {p.free && (
                    <span
                      className="rounded px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-[0.14em]"
                      style={{
                        background: 'linear-gradient(135deg, #ffffff 0%, #d4d4d4 100%)',
                        color: '#0a0a0a'
                      }}
                    >
                      {t('picker.free')}
                    </span>
                  )}
                  {isFilled && (
                    <span className="flex h-4 w-4 items-center justify-center rounded-full bg-text-primary">
                      <Check className="h-2.5 w-2.5 text-bg-base" />
                    </span>
                  )}
                </div>
              </div>

              <p className="text-[11.5px] text-text-tertiary leading-snug">
                {PROVIDER_DESCRIPTIONS[p.id] ?? p.tagline}
              </p>

              {isOpen && (
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="mt-1"
                >
                  <input
                    type="password"
                    autoFocus
                    value={val}
                    onChange={(e) =>
                      setKeys((prev) => ({ ...prev, [p.id]: e.target.value }))
                    }
                    placeholder={t('onb.provKeyPlaceholder', { provider: p.label })}
                    className="w-full h-8 rounded border border-border bg-bg-base px-2.5 text-[12px] text-text-primary outline-none focus:border-border-strong transition-colors placeholder:text-text-muted"
                  />
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="flex items-center justify-between mt-auto pt-8 animate-rise" style={{ animationDelay: '120ms' }}>
        <button
          type="button"
          onClick={onBack}
          className="text-[12px] text-text-tertiary hover:text-text-primary transition-colors px-2 py-1 rounded"
        >
          {t('onb.back')}
        </button>
        <button
          type="button"
          onClick={handleNext}
          className="vlm-cta h-[36px] px-5 text-[13px]"
        >
          {hasAny ? t('onb.continue') : t('onb.skip')}
        </button>
      </div>
    </div>
  );
}
