import { useState } from 'react';
import { cn } from '@/lib/cn';
import { setTheme as applyAndSaveTheme } from '@/lib/appearance';
import { t, type TranslationKey } from '@/i18n';

type ThemeId = 'dark' | 'light' | 'hc';

interface ThemeTile {
  id: ThemeId;
  label: string;
  hint: TranslationKey;
  bg: string;
  surface: string;
  text: string;
  accent: string;
  border: string;
}

const THEMES: ThemeTile[] = [
  {
    id: 'dark',
    label: 'Charcoal',
    hint: 'onb.themeHintDark',
    bg: '#101010',
    surface: '#1d1d1d',
    text: '#ffffff',
    accent: '#ffffff',
    border: 'rgba(255,255,255,0.08)',
  },
  {
    id: 'light',
    label: 'Paper',
    hint: 'onb.themeHintLight',
    bg: '#f7f5f0',
    surface: '#eceae3',
    text: '#1a1916',
    accent: '#1a1916',
    border: 'rgba(0,0,0,0.10)',
  },
  {
    id: 'hc',
    label: 'High Contrast',
    hint: 'onb.themeHintHc',
    bg: '#000000',
    surface: '#0a0a0a',
    text: '#ffffff',
    accent: '#ffffff',
    border: 'rgba(255,255,255,0.22)',
  },
];

interface Props {
  onNext: (themeId: ThemeId) => void;
  onBack: () => void;
}

export function ThemeStep({ onNext, onBack }: Props) {
  const [selected, setSelected] = useState<ThemeId>('dark');

  const choose = (id: ThemeId): void => {
    setSelected(id);
    applyAndSaveTheme(id);
  };

  return (
    <div className="flex flex-col flex-1">
      <div className="animate-rise" style={{ animationDelay: '0ms' }}>
        <h2 className="vlm-onboarding-step-title">{t('onb.themeTitle')}</h2>
        <p className="vlm-onboarding-step-subtitle">
          {t('onb.themeSubtitle')}
        </p>
      </div>

      <div className="animate-rise mt-6 grid grid-cols-3 gap-2.5" style={{ animationDelay: '60ms' }}>
        {THEMES.map((th) => (
          <button
            key={th.id}
            type="button"
            onClick={() => choose(th.id)}
            className={cn(
              'vlm-onboarding-card flex flex-col gap-3 text-left',
              selected === th.id && 'is-active'
            )}
          >
            <div
              className="rounded-lg overflow-hidden"
              style={{ background: th.bg, padding: '12px', border: `1px solid ${th.border}` }}
            >
              <div className="flex flex-col gap-2">
                <div className="flex justify-end">
                  <div
                    className="text-[9px] leading-snug px-2.5 py-1.5 rounded-lg max-w-[80%]"
                    style={{ background: th.accent, color: th.bg }}
                  >
                    {t('onb.sampleUser')}
                  </div>
                </div>
                <div className="flex justify-start">
                  <div
                    className="text-[9px] leading-snug px-2.5 py-1.5 rounded-lg max-w-[90%]"
                    style={{ background: th.surface, color: th.text, border: `1px solid ${th.border}` }}
                  >
                    {t('onb.sampleReply')}
                  </div>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between">
              <div className="flex flex-col">
                <span className="text-[12.5px] font-medium text-text-primary">{th.label}</span>
                <span className="text-[10px] text-text-muted">{t(th.hint)}</span>
              </div>
              {selected === th.id && (
                <span className="flex h-4 w-4 items-center justify-center rounded-full bg-text-primary shrink-0">
                  <svg viewBox="0 0 12 12" fill="none" className="h-2.5 w-2.5">
                    <path d="M2 6l3 3 5-5" stroke="#0a0a0a" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </span>
              )}
            </div>
          </button>
        ))}
      </div>

      <div className="animate-rise mt-auto flex items-center justify-between pt-7" style={{ animationDelay: '120ms' }}>
        <button
          type="button"
          onClick={onBack}
          className="text-[12px] text-text-tertiary hover:text-text-primary transition-colors px-2 py-1 rounded"
        >
          {t('onb.back')}
        </button>
        <button
          type="button"
          onClick={() => onNext(selected)}
          className="vlm-cta h-[36px] px-5 text-[13px]"
        >
          {t('onb.continue')}
        </button>
      </div>
    </div>
  );
}
