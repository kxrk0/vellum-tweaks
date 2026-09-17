import { ArrowRight } from 'lucide-react';
import { BrandMark } from '../../BrandMark';
import { t, type TranslationKey } from '@/i18n';

interface Props {
  onNext: () => void;
}

/** Three things the product does. The glyphs went with the boxes: a 13px mark
 *  beside a name said nothing the name did not, and carried the feature-grid
 *  look with it. */
const HIGHLIGHTS: Array<{ title: TranslationKey; body: TranslationKey }> = [
  { title: 'onb.h1Title', body: 'onb.h1Body' },
  { title: 'onb.h2Title', body: 'onb.h2Body' },
  { title: 'onb.h3Title', body: 'onb.h3Body' },
];

export function WelcomeStep({ onNext }: Props) {
  return (
    // The title screen is one block, centred in the space the head and the
    // floor leave it. Stretching the shell so the progress rule sits near the
    // window's top edge pushed this step's content up with it and left the
    // Get Started button alone on the floor with 230px of nothing above it
    // (user screenshot 2026-09-15). The other steps want a head at the top and
    // a footer at the bottom, because they have a Back and a Continue; this
    // one has neither, so it is centred and its parts keep their own spacing.
    <div className="flex flex-1 flex-col items-center justify-center text-center">
      <div className="animate-rise" style={{ animationDelay: '0ms' }}>
        <div className="mb-6 flex justify-center">
          <BrandMark size={58} />
        </div>
      </div>

      <div className="animate-rise" style={{ animationDelay: '60ms' }}>
        <h1 className="vlm-onboarding-step-title">{t('onb.welcomeTitle')}</h1>
        <p className="vlm-onboarding-step-subtitle mx-auto mt-2.5 max-w-[42ch]">
          {t('onb.welcomeSubtitle')}
        </p>
      </div>

      {/* Three ruled columns, not three boxes. */}
      <div
        className="animate-rise mt-9 grid w-full grid-cols-3 gap-7"
        style={{ animationDelay: '120ms' }}
      >
        {HIGHLIGHTS.map((h) => (
          <div key={h.title} className="vlm-onboarding-feature">
            <span className="vlm-onboarding-feature-name">{t(h.title)}</span>
            <span className="vlm-onboarding-feature-body">{t(h.body)}</span>
          </div>
        ))}
      </div>

      <div className="animate-rise mt-10" style={{ animationDelay: '180ms' }}>
        <button
          type="button"
          onClick={onNext}
          className="vlm-cta h-[38px] gap-2 px-7 text-[13.5px] font-medium"
        >
          {t('onb.getStarted')}
          <ArrowRight className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
