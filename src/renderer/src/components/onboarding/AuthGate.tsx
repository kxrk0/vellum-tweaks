import { type ReactNode } from 'react';
import { useAccount } from '@renderer/stores/account';
import { OnboardingScreen } from './OnboardingScreen';

/**
 * Hard auth gate. Until the account store has hydrated and a session is
 * present, the user cannot reach the main UI — `children` is replaced with
 * the cinematic OnboardingScreen.
 *
 * The TitleBar and global modals (LoginFlowModal, etc.) live OUTSIDE this
 * component in App.tsx so window controls and the in-flight login dialog
 * remain available even while gated.
 */
export function AuthGate({ children }: { children: ReactNode }) {
  const account = useAccount((s) => s.account);
  const hydrated = useAccount((s) => s.hydrated);

  if (!hydrated) {
    return <HydratingFallback />;
  }

  if (!account) {
    return <OnboardingScreen />;
  }

  return <>{children}</>;
}

function HydratingFallback() {
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center">
      <div className="vlm-pulse flex items-center gap-2 text-[12px] tracking-[0.18em] text-text-tertiary">
        <span
          aria-hidden
          className="h-1.5 w-1.5 rounded-full"
          style={{ background: 'linear-gradient(135deg, #ffffff, #d4d4d4)' }}
        />
        VELLUM TWEAKS
      </div>
    </div>
  );
}
