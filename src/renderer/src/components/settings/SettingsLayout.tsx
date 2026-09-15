import { UserRound } from 'lucide-react';
import { t } from '@/i18n';
import { cn } from '@/lib/cn';
import { SECTION_ICONS } from './section-icons';
import { useLicenseStore } from '@/stores/license';
import { useAccount } from '@/stores/account';
import { tierLabel } from '@/lib/tier-label';

/**
 * The settings rail: every section, grouped, with the account at the top.
 *
 * Find went on 2026-09-15 (user call). It had moved three times looking for a
 * home it never had — a field above fourteen names read as a fifteenth
 * destination, an icon over the content pushed the tab's own title down a row,
 * and at the foot of the rail it was out of the reading path and out of mind.
 * Fourteen labelled destinations on one screen are already the index; a search
 * box over them, with a keyword-alias table behind it, was a second index
 * maintained by hand for a list short enough to read.
 */

export interface SettingsSectionDef {
  id: string;
  label: string;
}

export interface SettingsGroup {
  heading: string;
  sections: SettingsSectionDef[];
}

interface Props {
  groups: SettingsGroup[];
  activeId: string;
  onActiveIdChange: (id: string) => void;
  children: React.ReactNode;
}

export function SettingsLayout({ groups, activeId, onActiveIdChange, children }: Props) {
  const licenseStatus = useLicenseStore((s) => s.status);
  const hydrated = useLicenseStore((s) => s.hydrated);
  const profile = useAccount((s) => s.profile);

  // Signed out, the rail showed a real email address hardcoded as a
  // placeholder during development — so every person who installed the app saw
  // somebody else's, above their own settings (user report 2026-09-13). Signed
  // out there is no account, and the row says so and offers the one thing that
  // changes it.
  const signedIn = licenseStatus.payload !== null;
  const email = profile?.email ?? licenseStatus.payload?.email ?? null;
  const displayName = profile?.name ?? email;
  const tier = hydrated ? licenseStatus.tier : 'free';
  const avatarLetter = (displayName ?? 'G')[0]?.toUpperCase() ?? 'G';
  const planLabel = tierLabel(tier);

  return (
    <div className="vlm-settings-layout min-h-0 flex-1 overflow-hidden">
      {/* Rail */}
      <nav className="vlm-settings-rail" aria-label={t('settings.sectionsAria')}>
        {/* User card */}
        {signedIn ? (
          <div className="vlm-settings-user-card">
            {profile?.avatar ? (
              <img src={profile.avatar} alt="" className="vlm-settings-user-photo" />
            ) : (
              <div className="vlm-settings-user-avatar" aria-hidden>
                {avatarLetter}
              </div>
            )}
            <div className="vlm-settings-user-info">
              <div className="vlm-settings-user-email">{displayName}</div>
              <div className="vlm-settings-user-tier">{planLabel}</div>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => onActiveIdChange('account')}
            className="vlm-settings-user-card is-guest"
          >
            <div className="vlm-settings-user-avatar" aria-hidden>
              <UserRound size={13} strokeWidth={1.75} />
            </div>
            <div className="vlm-settings-user-info">
              <div className="vlm-settings-user-email">{t('account.guest')}</div>
              <div className="vlm-settings-user-tier">{t('account.guestAction')}</div>
            </div>
          </button>
        )}

        {groups.map((group) => (
          <div key={group.heading} className="mt-3">
            <div className="vlm-settings-rail-group">{group.heading}</div>
            {group.sections.map((section) => {
              const Icon = SECTION_ICONS[section.id];
              const isActive = activeId === section.id;
              return (
                <button
                  key={section.id}
                  type="button"
                  onClick={() => onActiveIdChange(section.id)}
                  className={cn('vlm-settings-rail-item', isActive && 'is-active')}
                >
                  {Icon && <Icon className="vlm-settings-rail-icon" aria-hidden />}
                  <span>{section.label}</span>
                </button>
              );
            })}
          </div>
        ))}
      </nav>

      {/* Content */}
      <div className="vlm-settings-content">{children}</div>
    </div>
  );
}
