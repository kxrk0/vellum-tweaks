import { Search } from 'lucide-react';
import { cn } from '@/lib/cn';
import { useLicenseStore } from '@/stores/license';
import { SECTION_ICONS } from './section-icons';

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
  searchQuery: string;
  onSearchChange: (q: string) => void;
  children: React.ReactNode;
}

function tierLabel(tier: 'free' | 'pro' | 'team'): string {
  if (tier === 'pro') return 'Pro Plan';
  if (tier === 'team') return 'Team Plan';
  return 'Free Plan';
}

export function SettingsLayout({
  groups,
  activeId,
  onActiveIdChange,
  searchQuery,
  onSearchChange,
  children
}: Props) {
  const licenseStatus = useLicenseStore((s) => s.status);
  const hydrated = useLicenseStore((s) => s.hydrated);

  const email = licenseStatus.payload?.email ?? 'irealfrex@gmail.com';
  const tier = hydrated ? licenseStatus.tier : 'free';
  const avatarLetter = email[0]?.toUpperCase() ?? 'U';
  const planLabel = tierLabel(tier);

  const q = searchQuery.toLowerCase().trim();

  const filteredGroups = q
    ? groups
        .map((g) => ({
          ...g,
          sections: g.sections.filter((s) => s.label.toLowerCase().includes(q))
        }))
        .filter((g) => g.sections.length > 0)
    : groups;

  return (
    <div className="vlm-settings-layout min-h-0 flex-1 overflow-hidden">
      {/* Rail */}
      <nav className="vlm-settings-rail" aria-label="Settings sections">
        {/* User card */}
        <div className="vlm-settings-user-card">
          <div className="vlm-settings-user-avatar" aria-hidden>
            {avatarLetter}
          </div>
          <div className="vlm-settings-user-info">
            <div className="vlm-settings-user-email">{email}</div>
            <div className="vlm-settings-user-tier">{planLabel}</div>
          </div>
        </div>

        {/* Search */}
        <div className="relative mb-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-text-muted" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search settings  Ctrl+F"
            className="h-8 w-full rounded-md border border-border-faint bg-bg-elevated pl-8 pr-3 text-[12px] text-text-primary outline-none placeholder:text-text-muted focus:border-border-strong"
          />
        </div>

        {filteredGroups.map((group, groupIdx) => (
          <div key={group.heading} className={groupIdx === 0 ? 'mt-3' : 'mt-3'}>
            <div className="vlm-settings-rail-group">{group.heading}</div>
            {group.sections.map((section) => {
              const Icon = SECTION_ICONS[section.id];
              const isActive = activeId === section.id;
              return (
                <button
                  key={section.id}
                  type="button"
                  onClick={() => onActiveIdChange(section.id)}
                  className={cn(
                    'vlm-settings-rail-item',
                    isActive && 'is-active'
                  )}
                >
                  {Icon && (
                    <Icon
                      className={cn(
                        'vlm-settings-rail-icon',
                        isActive ? 'text-text-primary' : 'text-text-muted'
                      )}
                      aria-hidden
                    />
                  )}
                  {section.label}
                </button>
              );
            })}
          </div>
        ))}
      </nav>

      {/* Content */}
      <div className="vlm-settings-content">
        {children}
      </div>
    </div>
  );
}
