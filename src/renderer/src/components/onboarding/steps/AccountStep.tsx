import { useEffect } from 'react';
import { ArrowRight, Check, ExternalLink, LogIn } from 'lucide-react';

import { useAccount } from '@/stores/account';
import { useLicenseStore } from '@/stores/license';
import { t } from '@/i18n';

interface Props {
  onNext: () => void;
  onBack: () => void;
}

/**
 * Sign-in, offered once and never insisted on.
 *
 * The skip is a full-weight control beside the sign-in, not a link in the
 * corner: the app is local-first and works identically signed out, so a step
 * that looked like a wall would be lying about what it gates. What the step
 * has to make clear in one line is that nothing here reaches the user's code.
 */
export function AccountStep({ onNext, onBack }: Props) {
  const state = useAccount((s) => s.state);
  const start = useAccount((s) => s.start);
  const init = useAccount((s) => s.init);
  const signedIn = useLicenseStore((s) => s.status.payload !== null);
  const email = useLicenseStore((s) => s.status.payload?.email ?? null);

  useEffect(() => {
    void init();
  }, [init]);

  return (
    <div className="flex flex-1 flex-col items-center justify-center px-8 text-center">
      <div className="animate-rise">
        <h1 className="vlm-onboarding-step-title">{t('onb.accountTitle')}</h1>
        <p className="vlm-onboarding-step-subtitle mx-auto mt-3 max-w-[560px] text-[15.5px] leading-relaxed">
          {t('onb.accountSubtitle')}
        </p>
      </div>

      <div className="animate-rise mt-9 w-full max-w-[420px]" style={{ animationDelay: '80ms' }}>
        {signedIn ? (
          <div className="vlm-onboarding-card flex items-center gap-2.5 text-left">
            <Check size={14} strokeWidth={2.25} className="shrink-0 text-success" aria-hidden />
            <span className="truncate text-[13.5px] text-text-primary">{email}</span>
          </div>
        ) : state.phase === 'waiting' ? (
          <div className="vlm-onboarding-card flex flex-col gap-2 text-left">
            <span className="vlm-account-code self-start">{state.userCode}</span>
            <span className="text-[12px] leading-relaxed text-text-tertiary">
              {t('account.codeNote')}
            </span>
            <a
              href={state.verificationUri}
              target="_blank"
              rel="noreferrer"
              className="vlm-account-link"
            >
              {state.verificationUri.replace(/^https?:\/\//, '')}
              <ExternalLink size={11} strokeWidth={1.75} aria-hidden />
            </a>
          </div>
        ) : (
          <>
            <button
              type="button"
              onClick={() => void start()}
              className="vlm-cta h-[38px] w-full gap-2 px-6 text-[13px] font-medium"
            >
              <LogIn size={15} strokeWidth={1.75} aria-hidden />
              {t('account.signInAction')}
            </button>
            {state.phase === 'error' && (
              <p className="mt-3 text-[12px] leading-relaxed text-danger">{state.message}</p>
            )}
          </>
        )}
      </div>

      <div className="animate-rise mt-auto flex items-center justify-between pt-7" style={{ animationDelay: '140ms' }}>
        <button
          type="button"
          onClick={onBack}
          className="rounded px-2 py-1 text-[12px] text-text-tertiary transition-colors hover:text-text-primary"
        >
          {t('onb.back')}
        </button>
        <button
          type="button"
          onClick={onNext}
          className="vlm-cta h-[36px] gap-2 px-5 text-[13px] font-medium"
        >
          {signedIn ? t('onb.continue') : t('onb.accountSkip')}
          <ArrowRight className="h-[15px] w-[15px]" />
        </button>
      </div>
    </div>
  );
}
