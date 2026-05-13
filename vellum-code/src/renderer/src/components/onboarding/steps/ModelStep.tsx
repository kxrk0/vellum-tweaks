import { useState } from 'react';
import { Check } from 'lucide-react';
import { cn } from '@/lib/cn';
import type { ProviderId } from '@/lib/types';

interface ModelRow {
  id: string;
  label: string;
  note: string;
  provider: ProviderId;
  recommended?: boolean;
}

const ALL_MODELS: ModelRow[] = [
  {
    id: 'claude-opus-4-7',
    label: 'Anthropic Claude Opus 4.7',
    note: 'Highest capability · best for complex engineering',
    provider: 'anthropic' as ProviderId,
    recommended: true
  },
  {
    id: 'claude-sonnet-4-6',
    label: 'Anthropic Claude Sonnet 4.6',
    note: 'Balanced speed + quality · ideal for daily use',
    provider: 'anthropic' as ProviderId
  },
  {
    id: 'gpt-5-pro',
    label: 'OpenAI GPT-5 Pro',
    note: 'Strongest OpenAI model · broad reasoning',
    provider: 'openai' as ProviderId
  },
  {
    id: 'gpt-4o',
    label: 'OpenAI GPT-4o',
    note: 'Fast and capable · great for chat + code',
    provider: 'openai' as ProviderId
  },
  {
    id: 'gemini-2.0-flash',
    label: 'Google Gemini 2.0 Flash',
    note: 'Ultra-fast · free tier available',
    provider: 'google' as ProviderId
  },
  {
    id: 'deepseek/deepseek-r1:free',
    label: 'DeepSeek R1 (via OpenRouter)',
    note: 'Powerful open-weight reasoning · free',
    provider: 'openrouter' as ProviderId
  },
  {
    id: 'gpt-oss:120b-cloud',
    label: 'Ollama GPT-OSS 120B',
    note: 'Open-source flagship · cloud-hosted free',
    provider: 'ollama' as ProviderId
  },
  {
    id: 'qwen3-coder:480b-cloud',
    label: 'Ollama Qwen3 Coder 480B',
    note: 'Code-tuned MoE · 262k context · cloud-hosted',
    provider: 'ollama' as ProviderId
  }
];

interface Props {
  configuredProviders: ProviderId[];
  onNext: (modelId: string) => void;
  onBack: () => void;
}

export function ModelStep({ configuredProviders, onNext, onBack }: Props) {
  const available = ALL_MODELS.filter((m) => configuredProviders.includes(m.provider));
  const defaultChoice = available.find((m) => m.recommended) ?? available[0];
  const [selected, setSelected] = useState<string>(defaultChoice?.id ?? '');

  function handleNext() {
    if (!selected) return;
    onNext(selected);
  }

  return (
    <div className="flex flex-col flex-1">
      <div className="animate-rise" style={{ animationDelay: '0ms' }}>
        <h2 className="vlm-onboarding-step-title">Default model</h2>
        <p className="vlm-onboarding-step-subtitle">
          Choose which model Vellum uses when you start a new conversation.
        </p>
      </div>

      <div className="flex flex-col gap-2 mt-8 animate-rise" style={{ animationDelay: '60ms' }}>
        {available.length === 0 && (
          <p className="text-[13px] text-text-tertiary">
            No models available — go back and add at least one API key.
          </p>
        )}
        {available.map((m) => {
          const isSelected = selected === m.id;
          return (
            <button
              key={m.id}
              type="button"
              onClick={() => setSelected(m.id)}
              className={cn(
                'flex items-center gap-4 rounded-[10px] border px-4 py-3 text-left transition-all duration-150',
                isSelected
                  ? 'border-text-primary bg-bg-elevated'
                  : 'border-border-faint bg-bg-elevated hover:border-border-strong'
              )}
            >
              {/* Radio indicator */}
              <span
                className={cn(
                  'flex h-4 w-4 shrink-0 items-center justify-center rounded-full border transition-all',
                  isSelected
                    ? 'border-text-primary bg-text-primary'
                    : 'border-border-strong bg-transparent'
                )}
              >
                {isSelected && <Check className="h-2.5 w-2.5 text-bg-base" />}
              </span>

              <div className="flex flex-col gap-0.5 min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="text-[13px] font-medium text-text-primary tracking-[-0.01em]">
                    {m.label}
                  </span>
                  {m.recommended && (
                    <span
                      className="rounded px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-[0.14em]"
                      style={{
                        background: 'linear-gradient(135deg, #ffffff 0%, #d4d4d4 100%)',
                        color: '#0a0a0a'
                      }}
                    >
                      Recommended
                    </span>
                  )}
                </div>
                <span className="text-[11.5px] text-text-tertiary truncate">{m.note}</span>
              </div>
            </button>
          );
        })}
      </div>

      <div className="flex items-center justify-between mt-auto pt-8 animate-rise" style={{ animationDelay: '120ms' }}>
        <button
          type="button"
          onClick={onBack}
          className="text-[12px] text-text-tertiary hover:text-text-primary transition-colors px-2 py-1 rounded"
        >
          Back
        </button>
        <button
          type="button"
          onClick={handleNext}
          disabled={!selected}
          className="vlm-cta h-[36px] px-5 text-[13px]"
        >
          Continue
        </button>
      </div>
    </div>
  );
}
