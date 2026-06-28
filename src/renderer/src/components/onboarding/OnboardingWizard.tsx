import { useState, useCallback } from 'react';
import { cn } from '@/lib/cn';
import type { ProviderId } from '@/lib/types';
import { host } from '@/lib/host';
import { useChat } from '@/stores/chat';
import { WelcomeStep } from './steps/WelcomeStep';
import { ThemeStep } from './steps/ThemeStep';
import { TypefaceStep } from './steps/TypefaceStep';
import { TerminalStep } from './steps/TerminalStep';
import { ProvidersStep } from './steps/ProvidersStep';
import { ModelStep } from './steps/ModelStep';
import { WorkspaceStep } from './steps/WorkspaceStep';

const TOTAL_STEPS = 7;
const STORAGE_KEY = 'vellum.onboarding.complete';

interface Props {
  onComplete: () => void;
}

type StepIndex = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export function OnboardingWizard({ onComplete }: Props) {
  const [step, setStep] = useState<StepIndex>(1);
  const [configuredProviders, setConfiguredProviders] = useState<ProviderId[]>([]);
  const setModel = useChat((s) => s.setModel);

  const advance = useCallback(() => {
    setStep((s) => Math.min(s + 1, TOTAL_STEPS) as StepIndex);
  }, []);

  const retreat = useCallback(() => {
    setStep((s) => Math.max(s - 1, 1) as StepIndex);
  }, []);

  // Providers step → persist API keys, derive configured providers list.
  const handleProvidersDone = useCallback(
    async (keys: Partial<Record<ProviderId, string>>) => {
      const providers: ProviderId[] = [];
      for (const [id, val] of Object.entries(keys) as [ProviderId, string | undefined][]) {
        const trimmed = (val ?? '').trim();
        if (!trimmed) continue;
        providers.push(id);
        try {
          if (window.api.secrets?.setKey) {
            await window.api.secrets.setKey(id, trimmed);
            host.send({ type: 'set-api-key', provider: id, key: trimmed });
          } else {
            localStorage.setItem(`vellum.onboarding.keys.${id}`, trimmed);
          }
        } catch {
          localStorage.setItem(`vellum.onboarding.keys.${id}`, trimmed);
        }
      }
      setConfiguredProviders(providers);
      advance();
    },
    [advance]
  );

  // Model step → persist default model.
  const handleModelDone = useCallback(
    (modelId: string) => {
      localStorage.setItem('vellum.defaultModel', modelId);
      const provider = configuredProviders[0] ?? ('anthropic' as ProviderId);
      setModel(provider, modelId);
      try {
        host.send({ type: 'change-model', provider, model: modelId });
      } catch {
        // not fatal
      }
      advance();
    },
    [advance, configuredProviders, setModel]
  );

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
          {step === 2 && <ThemeStep onNext={advance} onBack={retreat} />}
          {step === 3 && <TypefaceStep onNext={advance} onBack={retreat} />}
          {step === 4 && <TerminalStep onNext={advance} onBack={retreat} />}
          {step === 5 && (
            <ProvidersStep
              onNext={(keys) => void handleProvidersDone(keys)}
              onBack={retreat}
            />
          )}
          {step === 6 && (
            <ModelStep
              configuredProviders={configuredProviders}
              onNext={handleModelDone}
              onBack={retreat}
            />
          )}
          {step === 7 && <WorkspaceStep onFinish={handleFinish} onBack={retreat} />}
        </div>
      </div>
    </div>
  );
}
