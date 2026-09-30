import { useState } from 'react';
import { cn } from '@/lib/cn';
import { setFontFamily as applyAndSaveFontFamily } from '@/lib/appearance';
import { t, type TranslationKey } from '@/i18n';

interface FaceTile {
  id: string;
  label: string;
  hint: TranslationKey;
  stack: string;
}

const FACES: FaceTile[] = [
  {
    id: 'geist',
    label: 'Geist',
    hint: 'onb.faceHintGeist',
    stack: "'Geist Variable', ui-sans-serif, system-ui, sans-serif",
  },
  {
    id: 'newsreader',
    label: 'Newsreader',
    hint: 'onb.faceHintNewsreader',
    stack: "'Newsreader Variable', Georgia, 'Times New Roman', serif",
  },
  {
    id: 'geist-mono',
    label: 'Geist Mono',
    hint: 'onb.faceHintMono',
    stack: "'Geist Mono Variable', ui-monospace, monospace",
  },
  {
    id: 'system',
    label: 'System',
    hint: 'onb.faceHintSystem',
    stack: "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
  },
];

interface Props {
  onNext: (faceId: string) => void;
  onBack: () => void;
}

export function TypefaceStep({ onNext, onBack }: Props) {
  const [selected, setSelected] = useState('geist');

  const choose = (id: string): void => {
    setSelected(id);
    applyAndSaveFontFamily(id);
  };

  return (
    <div className="flex flex-col flex-1">
      <div className="animate-rise" style={{ animationDelay: '0ms' }}>
        <h2 className="vlm-onboarding-step-title">{t('onb.typeTitle')}</h2>
        <p className="vlm-onboarding-step-subtitle">
          {t('onb.typeSubtitle')}
        </p>
      </div>

      <div className="grid grid-cols-2 gap-2.5 mt-6 animate-rise" style={{ animationDelay: '60ms' }}>
        {FACES.map((f) => (
          <button
            key={f.id}
            type="button"
            onClick={() => choose(f.id)}
            className={cn(
              'vlm-onboarding-card flex flex-col gap-2 text-left',
              selected === f.id && 'is-active'
            )}
          >
            <div
              className="text-[22px] leading-tight text-text-primary"
              style={{ fontFamily: f.stack }}
            >
              {t('onboard.specimen')}
            </div>
            <div className="flex items-center justify-between">
              <div className="flex flex-col">
                <span className="text-[12.5px] font-medium text-text-primary">{f.label}</span>
                <span className="text-[10px] text-text-muted">{t(f.hint)}</span>
              </div>
              {selected === f.id && (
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
