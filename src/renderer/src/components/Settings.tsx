import { useEffect, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Check,
  Eye,
  EyeOff,
  KeyRound,
  Trash2,
  X,
  Zap
} from 'lucide-react';
import { cn } from '@/lib/cn';
import { host } from '@/lib/host';
import { useChat } from '@/stores/chat';
import { useWorkspaceSettings } from '@/stores/workspaceSettings';
import { PROVIDERS, type ProviderEntry } from '@/lib/providers';
import { BrandMark } from './BrandMark';
import { MemoryTab } from './settings/MemoryTab';
import { RulesTab } from './settings/RulesTab';
import { HooksTab } from './settings/HooksTab';
import { MCPTab } from './settings/MCPTab';
import { GitHubTab } from './settings/GitHubTab';
import { SkillsTab } from './settings/SkillsTab';
import { RecipesTab } from './settings/RecipesTab';
import { SettingsLayout, type SettingsGroup } from './settings/SettingsLayout';
import { Toggle } from './settings/SettingsRow';
import { SettingsSection } from './settings/SettingsSection';
import { GeneralSection } from './settings/GeneralSection';
import { AccountSection } from './settings/AccountSection';
import { AppearanceSection } from './settings/AppearanceSection';
import { PermissionRulesSection } from './settings/PermissionRulesSection';
import { PrivacySection } from './settings/PrivacySection';
import { MarketplaceBrowser } from './marketplace/MarketplaceBrowser';
import { PluginManagerSection } from './settings/PluginManagerSection';
import { SpendLimitsSection } from './settings/SpendLimitsSection';
import { AgentsTab } from './settings/AgentsTab';
import { useT, type TranslationKey } from '@/i18n';
import { confirm as confirmDialog } from './ConfirmDialog';

// The complete set of navigable section ids
export type SettingsTab =
  | 'account'
  | 'general'
  | 'appearance'
  | 'providers'
  | 'memory'
  | 'rules'
  | 'agents'
  | 'skills'
  | 'recipes'
  | 'mcp'
  | 'hooks'
  | 'permission-rules'
  | 'privacy'
  | 'marketplace'
  | 'plugins'
  | 'git'
  | 'extensions'
  | 'spend-limits';

// Group/section labels resolve through the dictionary at render time so the
// nav follows the active language; ids stay stable (deep links, aliases).
function buildGroups(tt: (key: TranslationKey) => string): SettingsGroup[] {
  return [
    {
      heading: tt('settings.group.general'),
      sections: [
        { id: 'account',      label: tt('settings.section.account') },
        { id: 'general',      label: tt('settings.general') },
        { id: 'appearance',   label: tt('settings.section.appearance') },
        { id: 'privacy',      label: tt('settings.section.privacy') },
        { id: 'permission-rules', label: tt('settings.section.permissions') },
        { id: 'spend-limits', label: tt('settings.section.spendLimits') },
      ]
    },
    {
      heading: tt('settings.group.ai'),
      sections: [
        { id: 'providers', label: tt('settings.section.providers') },
        { id: 'memory',    label: tt('settings.section.memory') },
        { id: 'rules',     label: tt('settings.section.rules') },
        { id: 'agents',    label: tt('settings.section.agents') },
        { id: 'skills',    label: tt('settings.section.skills') },
        { id: 'recipes',   label: tt('settings.section.recipes') },
      ]
    },
    {
      heading: tt('settings.group.integrations'),
      sections: [
        { id: 'plugins',     label: tt('settings.section.plugins') },
        { id: 'git',         label: tt('settings.section.git') },
        { id: 'mcp',         label: 'MCP' },
        { id: 'hooks',       label: tt('settings.section.hooks') },
      ]
    }
  ];
}

/** Static id list for hash-based deep links — labels are locale-dependent,
 *  ids are not. */
export const ALL_SECTION_IDS: SettingsTab[] = [
  'account', 'general', 'appearance', 'privacy', 'permission-rules', 'spend-limits',
  'providers', 'memory', 'rules', 'agents', 'skills', 'recipes',
  'plugins', 'git', 'mcp', 'hooks',
];

interface SettingsContentProps {
  /** Called when user explicitly closes (e.g. "Done" button or tab × from EditorPane). */
  onClose?: () => void;
  /** Open directly to a specific section (e.g. 'index' from IndexProgressChip). */
  initialTab?: SettingsTab;
}

/**
 * Pure settings body — layout + sections, no modal chrome.
 * Renders as a flex column that fills its parent (100%/100%).
 * Used both inside the editor virtual tab and inside the modal wrapper below.
 */
export function SettingsContent({ initialTab }: SettingsContentProps) {
  const tt = useT();
  const [activeId, setActiveId] = useState<SettingsTab>(() => {
    const hash = window.location.hash.replace('#', '') as SettingsTab;
    if (ALL_SECTION_IDS.includes(hash)) return hash;
    if (initialTab) return initialTab;
    return 'general';
  });
  const [searchQuery, setSearchQuery] = useState('');
  const groups = buildGroups(tt);

  // Keep URL hash in sync so deep-linking works
  useEffect(() => {
    window.location.hash = activeId;
    return () => {
      history.replaceState(null, '', window.location.pathname + window.location.search);
    };
  }, [activeId]);

  return (
    <div className="flex h-full flex-col overflow-hidden bg-bg-base">
      <SettingsLayout
        groups={groups}
        activeId={activeId}
        onActiveIdChange={(id) => setActiveId(id as SettingsTab)}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
      >
        {activeId === 'account'    && <AccountSection />}
        {activeId === 'general'    && <GeneralSection />}
        {activeId === 'appearance' && <AppearanceSection />}
        {activeId === 'providers'  && <ProvidersTab />}
        {activeId === 'memory'     && <MemoryTab />}
        {activeId === 'rules'      && <RulesTab />}
        {activeId === 'hooks'      && <HooksTab />}
        {activeId === 'git'        && <GitHubTab />}
        {activeId === 'mcp'        && <MCPTab />}
        {activeId === 'skills'     && <SkillsTab />}
        {activeId === 'agents'     && <AgentsTab />}
        {activeId === 'recipes'         && <RecipesTab />}
        {activeId === 'permission-rules' && <PermissionRulesSection />}
        {activeId === 'privacy'          && <PrivacySection />}
        {(activeId === 'plugins' || activeId === 'marketplace' || activeId === 'extensions') && (
          <div className="flex flex-col gap-6">
            <PluginManagerSection />
            <MarketplaceBrowser />
          </div>
        )}
        {activeId === 'spend-limits'     && <SpendLimitsSection />}
      </SettingsLayout>
    </div>
  );
}

interface Props {
  onClose: () => void;
  /** Open directly to a specific section (e.g. 'index' from IndexProgressChip). */
  initialTab?: SettingsTab;
}

/**
 * Modal wrapper — renders SettingsContent inside the existing overlay chrome.
 * Kept for use when no workspace is open (no EditorPane available).
 */
export function Settings({ onClose, initialTab }: Props) {
  // Esc closes the modal — common dialog convention.
  // Focus trap: Tab cycles within the modal so keyboard users can't
  // accidentally land on chat input chrome that's visually obscured.
  const rootRef = useRef<HTMLDivElement>(null);

  // A setting whose result is somewhere else closes the modal on its way out:
  // GitHub sign-in opens a terminal with a one-time code in it, and the code
  // was being printed behind the panel the user pressed the button in.
  useEffect(() => {
    const close = (): void => onClose();
    window.addEventListener('vlm:close-settings', close);
    return () => window.removeEventListener('vlm:close-settings', close);
  }, [onClose]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent): void {
      // Esc — close.
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      // Tab — keep focus inside the modal.
      if (e.key !== 'Tab') return;
      const root = rootRef.current;
      if (!root) return;
      const focusables = Array.from(
        root.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((el) => el.offsetParent !== null);
      if (focusables.length === 0) return;
      const first = focusables[0]!;
      const last = focusables[focusables.length - 1]!;
      const active = document.activeElement as HTMLElement | null;
      if (e.shiftKey) {
        if (active === first || !root.contains(active)) {
          e.preventDefault();
          last.focus();
        }
      } else {
        if (active === last) {
          e.preventDefault();
          first.focus();
        }
      }
    }
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-30 grid place-items-center p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Vellum settings"
    >
      {/* Dim backdrop — click to close; keeps the app visible behind so the
          user never feels locked into a full-screen mode. */}
      <div
        className="vlm-settings-backdrop absolute inset-0"
        onClick={onClose}
        aria-hidden
      />

      {/* Centered card */}
      <div
        ref={rootRef}
        className="vlm-settings-modal relative flex w-full max-w-[980px] h-[calc(100vh-96px)] max-h-[780px] min-h-[420px] flex-col overflow-hidden"
      >
        {/* Header with close button */}
        <header className="vlm-settings-head">
          <BrandMark size={18} />
          <span className="vlm-settings-head-title"><b>Vellum</b> Settings</span>
          <div className="flex-1" />
          <button type="button" onClick={onClose} className="vlm-topbar-nav" aria-label="Close settings">
            <X size={13} strokeWidth={1.75} />
          </button>
        </header>

        {/* Body — reuse content without the compact header */}
        <div className="min-h-0 flex-1">
          <SettingsContent initialTab={initialTab} />
        </div>
      </div>
    </div>
  );
}

/* ── Providers tab ────────────────────────────────────────────────── */

function ProvidersTab() {
  const configured = useChat((s) => s.configuredProviders);
  const activeProvider = useChat((s) => s.provider);
  const workspacePath = useWorkspaceSettings((s) => s.workspacePath);

  return (
    <SettingsSection
      title="Providers"
      description="Paste a key for each provider you use. Keys live in the OS keychain and leave the machine only inside a request to that provider."
    >
      <div className="vlm-settings-card">
        {PROVIDERS.map((p) => (
          <ProviderRow
            key={p.id}
            entry={p}
            configured={configured.includes(p.id)}
            isActive={p.id === activeProvider}
            workspacePath={workspacePath}
          />
        ))}
      </div>
    </SettingsSection>
  );
}

const VALIDATED_KEY_PREFIX = 'vellum.provider.validated.';

function relValidated(
  ts: number,
  tt: (k: TranslationKey, v?: Record<string, string | number>) => string
): string {
  const s = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (s < 45) return tt('time.justNow');
  if (s < 3600) return tt('time.minutesAgo', { count: Math.floor(s / 60) });
  if (s < 86400) return tt('time.hoursAgo', { count: Math.floor(s / 3600) });
  return tt('time.daysAgo', { count: Math.floor(s / 86400) });
}

function ProviderRow({
  entry,
  configured,
  isActive,
  workspacePath
}: {
  entry: ProviderEntry;
  configured: boolean;
  isActive: boolean;
  workspacePath: string | null;
}) {
  const [draft, setDraft] = useState('');
  const [revealed, setRevealed] = useState(false);
  const [savingState, setSavingState] = useState<'idle' | 'saving' | 'saved' | 'invalid'>('idle');
  // Workspace-scoped key toggle state
  const [wsScope, setWsScope] = useState(false);
  const [wsDraft, setWsDraft] = useState('');
  const [wsRevealed, setWsRevealed] = useState(false);
  const [wsSavingState, setWsSavingState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [wsHasKey, setWsHasKey] = useState(false);
  // Anthropic 1M-context opt-in (global app setting). Only surfaced for the
  // Anthropic row once a key is configured.
  const [oneM, setOneM] = useState(false);
  const wsSettings = useWorkspaceSettings((s) => s.settings);
  const setModel = useChat((s) => s.setModel);
  const clearProviderModels = useChat((s) => s.clearProviderModels);
  const tt = useT();
  const models = useChat((s) => s.modelsByProvider[entry.id]);
  const [lastValidated, setLastValidated] = useState<number | null>(() => {
    try {
      const v = localStorage.getItem(VALIDATED_KEY_PREFIX + entry.id);
      return v ? Number(v) : null;
    } catch {
      return null;
    }
  });

  // Pull the model list once so the card can show a count — the picker
  // normally fetches lazily on open, but the settings card wants it up front.
  useEffect(() => {
    if (configured && !models) host.send({ type: 'list-models', provider: entry.id });
  }, [configured, models, entry.id]);

  // Load the persisted 1M flag for the Anthropic row.
  useEffect(() => {
    if (entry.id !== 'anthropic') return;
    void window.api?.appSettings?.get().then((s) => setOneM(s.anthropic1MContext === true));
  }, [entry.id]);

  const toggleOneM = (): void => {
    const next = !oneM;
    setOneM(next);
    void window.api?.appSettings?.set({ anthropic1MContext: next });
  };

  // Check if this provider has a workspace-scoped key on mount / workspace change.
  useEffect(() => {
    if (!workspacePath) { setWsHasKey(false); return; }
    void window.api?.secrets?.listWorkspaceKeys(workspacePath).then((providers) => {
      setWsHasKey(providers.includes(entry.id));
    });
  }, [workspacePath, entry.id]);

  // When the host confirms the global key is configured, flip into "saved".
  useEffect(() => {
    if (savingState !== 'saving') return;
    if (configured) {
      setSavingState('saved');
      setDraft('');
      const t = setTimeout(() => setSavingState('idle'), 1400);
      return () => clearTimeout(t);
    }
  }, [configured, savingState]);

  const onSave = async (): Promise<void> => {
    const key = draft.trim();
    if (!key) return;
    setSavingState('saving');
    // Probe the key before committing — a bad key would otherwise flip the row
    // straight to "Connected" and only surface as a 401 on the first message.
    let valid = true;
    try {
      const r = await window.api?.models?.validateKey(entry.id, key);
      if (r && r.valid === false) valid = false;
    } catch {
      // Probe itself failed (offline, etc.) — don't block a possibly-good key.
    }
    if (!valid) {
      setSavingState('invalid');
      return;
    }
    // Record the successful validation so the card can show key health.
    const ts = Date.now();
    try {
      localStorage.setItem(VALIDATED_KEY_PREFIX + entry.id, String(ts));
    } catch {
      /* storage unavailable — health timestamp is best-effort */
    }
    setLastValidated(ts);
    // Local store update so ModelPicker / agent context flips immediately.
    setModel(entry.id, entry.defaultModel);
    // Invalidate any previously-cached model list for this provider —
    // the new key may grant access to a different catalogue, and we
    // don't want the picker to keep showing stale models.
    clearProviderModels(entry.id);
    host.send({ type: 'set-api-key', provider: entry.id, key });
    host.send({
      type: 'change-model',
      provider: entry.id,
      model: entry.defaultModel
    });
    // Pre-warm the model list against the new key so the next picker
    // open is instant and surfaces real models, not the static fallback.
    host.send({ type: 'list-models', provider: entry.id });
  };

  const onSaveWsKey = (): void => {
    if (!wsDraft.trim() || !workspacePath) return;
    setWsSavingState('saving');
    void window.api?.secrets?.setWorkspaceKey(entry.id, wsDraft.trim(), workspacePath)
      .then((ok) => {
        if (!ok) { setWsSavingState('idle'); return; }
        setWsHasKey(true);
        setWsDraft('');
        // Mark this provider as having a workspace key in .vellum/settings.json.
        void useWorkspaceSettings.getState().save({
          providerKeyOverrides: {
            ...wsSettings.providerKeyOverrides,
            [entry.id]: true
          }
        });
        setWsSavingState('saved');
        const t = setTimeout(() => setWsSavingState('idle'), 1400);
        return () => clearTimeout(t);
      });
  };

  const onDeleteWsKey = (): void => {
    if (!workspacePath) return;
    void window.api?.secrets?.deleteWorkspaceKey(entry.id, workspacePath).then(() => {
      setWsHasKey(false);
      // Remove from providerKeyOverrides.
      const overrides = { ...wsSettings.providerKeyOverrides };
      delete overrides[entry.id];
      void useWorkspaceSettings.getState().save({ providerKeyOverrides: overrides });
    });
  };

  const onUseAsActive = (): void => {
    setModel(entry.id, entry.defaultModel);
    host.send({
      type: 'change-model',
      provider: entry.id,
      model: entry.defaultModel
    });
  };

  const onDelete = async (): Promise<void> => {
    const ok = await confirmDialog({
      title: `Remove ${entry.label} API key?`,
      body: 'The global key for this provider will be deleted. Workspace-scoped keys (if any) stay until removed separately.',
      confirmLabel: 'Remove key',
      danger: true,
    });
    if (!ok) return;
    host.send({ type: 'delete-api-key', provider: entry.id });
  };

  const keyField = (
    <div className="relative min-w-0 flex-1">
      <KeyRound className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-text-muted" />
      <input
        type={revealed ? 'text' : 'password'}
        value={draft}
        onChange={(e) => {
          setDraft(e.target.value);
          if (savingState === 'invalid') setSavingState('idle');
        }}
        onKeyDown={(e) => { if (e.key === 'Enter') void onSave(); }}
        placeholder={configured ? 'Replace key…' : `${entry.label} key`}
        className="vlm-settings-input vlm-settings-input--iconed"
        aria-label={`${entry.label} API key`}
      />
      {draft && (
        <button
          type="button"
          onClick={() => setRevealed((r) => !r)}
          aria-label={revealed ? 'Hide key' : 'Reveal key'}
          className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-text-muted hover:text-text-primary"
        >
          {revealed ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
        </button>
      )}
    </div>
  );

  return (
    <div className="vlm-provider">
      <div className="vlm-provider-head">
        <span className="vlm-provider-name">{entry.label}</span>
        {configured && (
          <span className={cn('vlm-provider-state', isActive && 'is-active')}>
            <span className="vlm-provider-dot" aria-hidden />
            {isActive ? 'Active' : 'Connected'}
          </span>
        )}
        {configured && typeof models?.length === 'number' && (
          <span className="vlm-provider-meta">{tt('provtab.models', { count: models.length })}</span>
        )}
        {configured && lastValidated !== null && (
          <span className="vlm-provider-meta">{tt('provtab.validated', { time: relValidated(lastValidated, tt) })}</span>
        )}
        <span className="flex-1" />
        <button
          type="button"
          onClick={() => host.send({ type: 'open-external', url: entry.keyUrl })}
          className="vlm-provider-link"
        >
          Get key
          <ArrowUpRight className="h-3 w-3" />
        </button>
      </div>
      <p className="vlm-provider-tagline">{entry.tagline}</p>

      <div className="mt-2.5 flex items-center gap-2">
        {keyField}
        <button
          type="button"
          onClick={() => void onSave()}
          disabled={!draft.trim() || savingState === 'saving'}
          className="vlm-settings-btn"
        >
          {savingState === 'saved' ? (
            <><Check className="mr-1 h-3.5 w-3.5" />Saved</>
          ) : savingState === 'saving' ? 'Checking…' : savingState === 'invalid' ? 'Invalid key' : 'Save'}
        </button>
      </div>

      {configured && (
        <div className="mt-2 flex items-center gap-4">
          {!isActive && (
            <button type="button" onClick={onUseAsActive} className="vlm-provider-link">
              <Zap className="h-3 w-3" />
              Use as active
            </button>
          )}
          <button type="button" onClick={() => void onDelete()} className="vlm-provider-link is-danger">
            <Trash2 className="h-3 w-3" />
            Remove key
          </button>
          {workspacePath && (
            <button type="button" onClick={() => setWsScope((v) => !v)} className="vlm-provider-link">
              {wsHasKey ? 'Workspace key set' : 'Workspace-only key'}
            </button>
          )}
          {entry.id === 'anthropic' && (
            <label className="ml-auto flex items-center gap-2 text-[12px] text-text-tertiary">
              1M context
              <Toggle checked={oneM} onChange={() => toggleOneM()} />
            </label>
          )}
        </div>
      )}

      {configured && workspacePath && wsScope && (
        <div className="mt-2 flex items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <KeyRound className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-text-muted" />
            <input
              type={wsRevealed ? 'text' : 'password'}
              value={wsDraft}
              onChange={(e) => setWsDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') onSaveWsKey(); }}
              placeholder={`Key for ${workspacePath.split(/[\\/]/).pop() ?? workspacePath} only`}
              className="vlm-settings-input vlm-settings-input--iconed"
            />
            {wsDraft && (
              <button
                type="button"
                onClick={() => setWsRevealed((r) => !r)}
                aria-label={wsRevealed ? 'Hide key' : 'Reveal key'}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-text-muted hover:text-text-primary"
              >
                {wsRevealed ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              </button>
            )}
          </div>
          <button type="button" onClick={onSaveWsKey} disabled={!wsDraft.trim() || wsSavingState === 'saving'} className="vlm-settings-btn">
            {wsSavingState === 'saved' ? <><Check className="mr-1 h-3.5 w-3.5" />Saved</> : wsSavingState === 'saving' ? 'Saving…' : 'Save'}
          </button>
          {wsHasKey && (
            <button type="button" onClick={onDeleteWsKey} className="vlm-settings-btn is-danger" title="Remove workspace key">
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      )}
    </div>
  );
}


