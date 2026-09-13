import { useState, useCallback } from 'react';
import { cn } from '@/lib/cn';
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
        <div className="flex items-center justify-between mb-4 shrink-0">
          <span className="font-mono text-[10px] uppercase tracking-[0.18em] text-text-muted">
            Step {step} / {TOTAL_STEPS}
          </span>
          <div className="vlm-onboarding-progress flex-1 ml-4">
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
        </div>

        <div className="flex flex-col flex-1 min-h-0 overflow-y-auto">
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
