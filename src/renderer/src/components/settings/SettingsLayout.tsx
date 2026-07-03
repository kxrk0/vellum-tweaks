import { useEffect, useRef } from 'react';
import { Search } from 'lucide-react';
import { cn } from '@/lib/cn';
import { useLicenseStore } from '@/stores/license';
import { SECTION_ICONS } from './section-icons';

/**
 * Keyword aliases — let users find a section by intent, not just exact label.
 * "api key" → Providers, "permission" → Permission Rules, "model" → Providers.
 * Each entry maps a search term to one or more section ids.
 */
const SECTION_ALIASES: Record<string, string[]> = {
  'api':         ['providers', 'api-server'],
  'key':         ['providers'],
  'apikey':      ['providers'],
  'token':       ['providers', 'api-server'],
  'server':      ['api-server', 'mcp'],
  'http':        ['api-server'],
  'bearer':      ['api-server'],
  'model':       ['providers', 'workspace'],
  'cost':        ['spend-limits'],
  'budget':      ['spend-limits'],
  'limit':       ['spend-limits'],
  'permission':  ['permission-rules', 'org-policy'],
  'allow':       ['permission-rules'],
  'deny':        ['permission-rules'],
  'plugin':      ['plugins', 'marketplace'],
  'extension':   ['extensions', 'plugins'],
  'shortcut':    ['general'],
  'theme':       ['appearance'],
  'colour':      ['appearance'],
  'color':       ['appearance'],
  'font':        ['editor', 'appearance'],
  'tab':         ['editor', 'tab'],
  'redaction':   ['privacy'],
  'redact':      ['privacy'],
  'secret':      ['providers', 'privacy'],
  'workspace':   ['workspace'],
  'project':     ['workspace'],
  'commit':      ['general'],
  'crash':       ['crashes'],
  'log':         ['llm-audit', 'crashes', 'audit'],
};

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

  // Aliased section ids — when the query matches an alias key, those section
  // ids also count as hits even if the label doesn't contain the query.
  const aliasedIds = new Set<string>();
  if (q) {
    for (const [alias, ids] of Object.entries(SECTION_ALIASES)) {
      if (alias.includes(q) || q.includes(alias)) {
        for (const id of ids) aliasedIds.add(id);
      }
    }
  }

  const filteredGroups = q
    ? groups
        .map((g) => ({
          ...g,
          sections: g.sections.filter(
            (s) => s.label.toLowerCase().includes(q) || aliasedIds.has(s.id),
          )
        }))
        .filter((g) => g.sections.length > 0)
    : groups;

  const noMatches = q.length > 0 && filteredGroups.length === 0;

  // Ctrl+F focuses the search input — placeholder already advertises the key.
  const searchInputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent): void {
      if ((e.ctrlKey || e.metaKey) && (e.key === 'f' || e.key === 'F')) {
        const active = document.activeElement;
        // Don't hijack Find when the editor / textarea has focus.
        if (active instanceof HTMLElement) {
          if (active.closest('.monaco-editor')) return;
          if (active.tagName === 'TEXTAREA') return;
        }
        if (searchInputRef.current) {
          e.preventDefault();
          searchInputRef.current.focus();
          searchInputRef.current.select();
        }
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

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
            ref={searchInputRef}
            type="search"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search settings  Ctrl+F"
            className="h-8 w-full rounded-md border border-border-faint bg-bg-elevated pl-8 pr-3 text-[12px] text-text-primary outline-none placeholder:text-text-muted focus:border-border-strong"
          />
        </div>

        {noMatches && (
          <div className="mt-4 px-2 text-center text-[11px] leading-relaxed text-text-muted">
            No settings match <span className="font-mono text-text-tertiary">&quot;{q}&quot;</span>.
            <br />
            Try terms like <span className="font-mono">api</span>, <span className="font-mono">theme</span>,
            <span className="font-mono"> permission</span>, or <span className="font-mono">cost</span>.
          </div>
        )}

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
