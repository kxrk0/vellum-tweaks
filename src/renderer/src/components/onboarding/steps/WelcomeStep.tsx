import { ArrowRight, Bot, GitBranch, TerminalSquare } from 'lucide-react';
import { BrandMark } from '../../BrandMark';
import { t, type TranslationKey } from '@/i18n';

interface Props {
  onNext: () => void;
}

const HIGHLIGHTS: Array<{ icon: typeof Bot; title: TranslationKey; body: TranslationKey }> = [
  { icon: Bot, title: 'onb.h1Title', body: 'onb.h1Body' },
  { icon: TerminalSquare, title: 'onb.h2Title', body: 'onb.h2Body' },
  { icon: GitBranch, title: 'onb.h3Title', body: 'onb.h3Body' },
];

export function WelcomeStep({ onNext }: Props) {
  return (
    <div className="flex flex-col items-center justify-center flex-1 text-center px-8">
      <div className="animate-rise" style={{ animationDelay: '0ms' }}>
        <div className="flex justify-center mb-7">
          <BrandMark size={76} />
        </div>
      </div>

      <div className="animate-rise" style={{ animationDelay: '60ms' }}>
        <h1 className="vlm-onboarding-step-title">{t('onb.welcomeTitle')}</h1>
        <p className="vlm-onboarding-step-subtitle mt-3 text-[15.5px] max-w-[560px] mx-auto leading-relaxed">
          {t('onb.welcomeSubtitle')}
        </p>
      </div>

      <div
        className="animate-rise mt-10 grid w-full max-w-[780px] grid-cols-3 gap-4"
        style={{ animationDelay: '120ms' }}
      >
        {HIGHLIGHTS.map((h) => (
          <div key={h.title} className="vlm-onboarding-card flex flex-col items-start gap-2 text-left">
            <span className="vlm-onboarding-tool-glyph">
              <h.icon className="h-4 w-4" strokeWidth={1.7} />
            </span>
            <span className="text-[13.5px] font-medium text-text-primary">{t(h.title)}</span>
            <span className="text-[12px] text-text-tertiary leading-relaxed">{t(h.body)}</span>
          </div>
        ))}
      </div>

      <div className="animate-rise mt-10" style={{ animationDelay: '180ms' }}>
        <button
          type="button"
          onClick={onNext}
          className="vlm-cta h-[44px] px-7 text-[14px] font-medium gap-2.5"
        >
          {t('onb.getStarted')}
          <ArrowRight className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
