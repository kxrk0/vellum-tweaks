import { useEffect } from 'react';
import { Check, ExternalLink, LogIn } from 'lucide-react';

import { SettingsSection } from './SettingsSection';
import { SettingsPanel } from './SettingsPanel';
import { SettingsRow } from './SettingsRow';
import { useAccount } from '@/stores/account';
import { useLicenseStore } from '@/stores/license';
import { SITE_URL } from '@shared/brand';
import { useT } from '@/i18n';

/**
 * The account tab.
 *
 * It opens by saying what signing in does NOT do, because that is the question
 * a local-first tool has to answer before it asks for an email: the agent, the
 * providers and the tools are identical signed out, on the user's own keys. An
 * account carries the plan between machines and nothing else.
 *
 * The sign-in itself happens in the user's browser — the app shows the code it
 * was given and waits. There is no password field here and never will be.
 */
export function AccountSection() {
  const tt = useT();
  const state = useAccount((s) => s.state);
  const start = useAccount((s) => s.start);
  const cancel = useAccount((s) => s.cancel);
  const signOut = useAccount((s) => s.signOut);
  const init = useAccount((s) => s.init);
  const license = useLicenseStore((s) => s.status);
  const profile = useAccount((s) => s.profile);

  useEffect(() => {
    void init();
  }, [init]);

  const signedIn = license.payload !== null;
  const email = profile?.email ?? license.payload?.email ?? '';
  const initial = (profile?.name ?? email ?? '?').charAt(0).toUpperCase();
  const planLabel =
    license.tier === 'max' ? 'Max' : license.tier === 'pro' ? 'Pro' : tt('account.planFree');

  return (
    <SettingsSection title={tt('account.title')} description={tt('account.description')}>
      <SettingsPanel title={tt('account.panelIdentity')} note={tt('account.panelIdentityNote')}>
        {signedIn ? (
          <>
            {/* The person, before the facts about them: a name and a face are
                what makes this read as an account rather than a licence key. */}
            <div className="vlm-account-identity">
              {profile?.avatar ? (
                <img src={profile.avatar} alt="" className="vlm-account-photo" />
              ) : (
                <span className="vlm-account-photo is-fallback" aria-hidden>
                  {initial}
                </span>
              )}
              <span className="vlm-account-identity-text">
                <span className="vlm-account-identity-name">
                  {profile?.name ?? tt('account.signedInAs')}
                </span>
                <span className="vlm-account-identity-email">{email}</span>
              </span>
              <span className="vlm-account-plan">
                <Check size={12} strokeWidth={2.25} aria-hidden />
                {planLabel}
              </span>
            </div>
            <SettingsRow
              variant="button"
              label={tt('account.signOut')}
              description={tt('account.signOutNote')}
              buttonLabel={tt('account.signOutAction')}
              onClick={() => void signOut()}
            />
          </>
        ) : state.phase === 'waiting' ? (
          <>
            <SettingsRow
              variant="custom"
              label={tt('account.codeLabel')}
              description={tt('account.codeNote')}
              control={<span className="vlm-account-code">{state.userCode}</span>}
            />
            <SettingsRow
              variant="custom"
              label={tt('account.openBrowser')}
              control={
                <a
                  href={state.verificationUri}
                  target="_blank"
                  rel="noreferrer"
                  className="vlm-account-link"
                >
                  {state.verificationUri.replace(/^https?:\/\//, '')}
                  <ExternalLink size={11} strokeWidth={1.75} aria-hidden />
                </a>
              }
            />
            <SettingsRow
              variant="button"
              label={tt('account.waitingLabel')}
              buttonLabel={tt('account.cancel')}
              onClick={() => void cancel()}
            />
          </>
        ) : (
          <>
            <SettingsRow
              variant="custom"
              label={tt('account.signIn')}
              description={tt('account.signInNote')}
              control={
                <button type="button" className="vlm-account-cta" onClick={() => void start()}>
                  <LogIn size={13} strokeWidth={1.75} aria-hidden />
                  {tt('account.signInAction')}
                </button>
              }
            />
            {state.phase === 'error' && (
              <SettingsRow
                variant="custom"
                label={tt('account.problem')}
                control={<span className="vlm-account-problem">{state.message}</span>}
              />
            )}
          </>
        )}
      </SettingsPanel>

      <SettingsPanel title={tt('account.panelPlans')} note={tt('account.panelPlansNote')}>
        <SettingsRow
          variant="custom"
          label={tt('account.comparePlans')}
          control={
            <a href={`${SITE_URL}/#pricing`} target="_blank" rel="noreferrer" className="vlm-account-link">
              vellumcode.com/#pricing
              <ExternalLink size={11} strokeWidth={1.75} aria-hidden />
            </a>
          }
        />
      </SettingsPanel>
    </SettingsSection>
  );
}
