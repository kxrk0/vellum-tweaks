import { useState, useCallback, useEffect } from 'react';
import { cn } from '@/lib/cn';
import { t } from '@/i18n';
import { WelcomeStep } from './steps/WelcomeStep';
import { AccountStep } from './steps/AccountStep';
import { ThemeStep } from './steps/ThemeStep';
import { TypefaceStep } from './steps/TypefaceStep';
import { TerminalStep } from './steps/TerminalStep';
import { WorkspaceStep } from './steps/WorkspaceStep';

const TOTAL_STEPS = 6;
const STORAGE_KEY = 'vellum.onboarding.complete';

interface Props {
  onComplete: () => void;
}

type StepIndex = 1 | 2 | 3 | 4 | 5 | 6;

export function OnboardingWizard({ onComplete }: Props) {
  const [step, setStep] = useState<StepIndex>(1);

  // The frame belongs to the flow that is on screen. A 1320×860 window is
  // built for a sidebar, a chat column and a rail; none of them are here, and
  // showing a six-decision wizard in it made the first thing anyone saw a
  // small card marooned in a large black field (user screenshot 2026-09-15).
  // The restore is in the cleanup as well as in the finish, so an unmount from
  // anywhere — a crash boundary, a hot reload — cannot leave the window small.
  useEffect(() => {
    void window.api?.window?.firstRun(true);
    return () => {
      void window.api?.window?.firstRun(false);
    };
  }, []);

  const advance = useCallback(() => {
    setStep((s) => Math.min(s + 1, TOTAL_STEPS) as StepIndex);
  }, []);

  const retreat = useCallback(() => {
    setStep((s) => Math.max(s - 1, 1) as StepIndex);
  }, []);

  // Provider / API-key setup deliberately lives in Settings, not onboarding —
  // a first-run user gets into the app immediately and adds a key when they're
  // ready. The chat composer nudges them to Settings if they try to send
  // without a key configured.
  const handleFinish = useCallback(() => {
    localStorage.setItem(STORAGE_KEY, '1');
    onComplete();
  }, [onComplete]);

  return (
    <div className="vlm-onboarding-overlay">
      <div className="vlm-onboarding-shell">
        {/* The rule spans the column, and the count sits under its left end —
            aligned with every title and card edge below it. Inline, the label
            pushed the line 95px in and it was the one horizontal element on
            screen that agreed with nothing (user call 2026-09-15). */}
        <div className="vlm-onboarding-head">
          <div className="vlm-onboarding-progress">
            {Array.from({ length: TOTAL_STEPS }).map((_, i) => (
              <div
                key={i}
                className={cn(
                  'vlm-onboarding-progress-step',
                  i < step - 1 && 'is-done',
                  i === step - 1 && 'is-active'
                )}
              />
            ))}
          </div>
          <span className="vlm-onboarding-count">
            {t('onboard.stepOf', { step, total: TOTAL_STEPS })}
          </span>
        </div>

        <div className="flex flex-col flex-1 min-h-0">
          {step === 1 && <WelcomeStep onNext={advance} />}
          {/* Identity before preferences, and skippable: the app is the same
              signed out, so this asks once and never blocks. */}
          {step === 2 && <AccountStep onNext={advance} onBack={retreat} />}
          {step === 3 && <ThemeStep onNext={advance} onBack={retreat} />}
          {step === 4 && <TypefaceStep onNext={advance} onBack={retreat} />}
          {step === 5 && <TerminalStep onNext={advance} onBack={retreat} />}
          {step === 6 && <WorkspaceStep onFinish={handleFinish} onBack={retreat} />}
        </div>
      </div>
    </div>
  );
}
