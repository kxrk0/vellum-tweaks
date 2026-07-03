import { useEffect, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Check,
  Eye,
  EyeOff,
  KeyRound,
  RotateCcw,
  Trash2,
  X,
  Zap
} from 'lucide-react';
import { cn } from '@/lib/cn';
import { host } from '@/lib/host';
import { useChat } from '@/stores/chat';
import { useWorkspaceSettings } from '@/stores/workspaceSettings';
import { PROVIDERS, type ProviderEntry } from '@/lib/providers';
import type { ProviderId } from '@/lib/types';
import { BrandMark } from './BrandMark';
import { MemoryTab } from './settings/MemoryTab';
import { RulesTab } from './settings/RulesTab';
import { HooksTab } from './settings/HooksTab';
import { WebTab } from './settings/WebTab';
import { MCPTab } from './settings/MCPTab';
import { SkillsTab } from './settings/SkillsTab';
import { RecipesTab } from './settings/RecipesTab';
import { SettingsLayout, type SettingsGroup } from './settings/SettingsLayout';
import { GeneralSection } from './settings/GeneralSection';
import { AppearanceSection } from './settings/AppearanceSection';
import { AccountSection } from './settings/AccountSection';
import { PermissionRulesSection } from './settings/PermissionRulesSection';
import { PrivacySection } from './settings/PrivacySection';
import { MarketplaceBrowser } from './marketplace/MarketplaceBrowser';
import { PluginManagerSection } from './settings/PluginManagerSection';
import { SpendLimitsSection } from './settings/SpendLimitsSection';
import { AgentsTab } from './settings/AgentsTab';
import { ApiServerSection } from './settings/ApiServerSection';
import { useT, type TranslationKey } from '@/i18n';
import { confirm as confirmDialog } from './ConfirmDialog';

// The complete set of navigable section ids
export type SettingsTab =
  | 'account'
  | 'general'
  | 'appearance'
  | 'providers'
  | 'workspace'
  | 'memory'
  | 'rules'
  | 'agents'
  | 'skills'
  | 'recipes'
  | 'mcp'
  | 'web'
  | 'hooks'
  | 'permission-rules'
  | 'privacy'
  | 'marketplace'
  | 'plugins'
  | 'extensions'
  | 'spend-limits'
  | 'api-server';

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
        { id: 'workspace', label: tt('settings.section.workspace') },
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
        { id: 'mcp',         label: 'MCP' },
        { id: 'web',         label: tt('settings.section.web') },
        { id: 'hooks',       label: tt('settings.section.hooks') },
        { id: 'api-server',  label: tt('settings.apiServer') },
      ]
    }
  ];
}

/** Static id list for hash-based deep links — labels are locale-dependent,
 *  ids are not. */
const ALL_SECTION_IDS: SettingsTab[] = [
  'account', 'general', 'appearance', 'privacy', 'permission-rules', 'spend-limits',
  'providers', 'workspace', 'memory', 'rules', 'agents', 'skills', 'recipes',
  'plugins', 'mcp', 'web', 'hooks', 'api-server',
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
        {activeId === 'workspace'  && <WorkspaceTab />}
        {activeId === 'memory'     && <MemoryTab />}
        {activeId === 'rules'      && <RulesTab />}
        {activeId === 'hooks'      && <HooksTab />}
        {activeId === 'web'        && <WebTab />}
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
        {activeId === 'api-server'       && <ApiServerSection />}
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
        className="vlm-settings-modal relative flex w-full max-w-[1120px] h-[82vh] max-h-[840px] min-h-[420px] flex-col overflow-hidden rounded-2xl border border-border-default bg-bg-base"
      >
        {/* Header with close button */}
        <header className="flex h-11 shrink-0 items-center gap-2 border-b border-border-faint px-5">
          <BrandMark size={22} />
          <div className="font-display text-[13px] font-semibold tracking-[-0.01em] text-text-primary">
            Settings
          </div>
          <div className="flex-1" />
          <button
            type="button"
            onClick={onClose}
            className="vlm-focus-ring grid h-7 w-7 place-items-center rounded text-text-tertiary hover:bg-bg-elevated hover:text-text-primary"
            aria-label="Close settings"
          >
            <X className="h-3.5 w-3.5" />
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
  const wsDefaultModel = useWorkspaceSettings((s) => s.settings.defaultModel);
  const workspacePath = useWorkspaceSettings((s) => s.workspacePath);

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-[800px]">
        {wsDefaultModel && (
          <div className="mb-4 flex items-center gap-2 rounded-md border border-border-faint bg-bg-surface px-3 py-2">
            <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-text-tertiary">
              from .vellum/settings.json
            </span>
            <span className="h-3 w-px bg-border-default" aria-hidden />
            <span className="text-[12px] text-text-secondary">
              Default model overridden to{' '}
              <code className="rounded bg-bg-elevated px-1 py-0.5 font-mono text-[11.5px] text-text-primary">
                {wsDefaultModel}
              </code>
            </span>
          </div>
        )}
        <SectionHeading>Providers</SectionHeading>
        <p className="mb-4 text-[12px] leading-relaxed text-text-tertiary">
          Add an API key for each provider you want to use. Keys are
          stored in VSCode&apos;s SecretStorage (OS keychain) and never
          leave your machine until a request is made.
        </p>

        <div className="flex flex-col gap-2.5">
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

        <div className="mt-8">
          <SectionHeading>Defaults</SectionHeading>
          <p className="text-[12px] leading-relaxed text-text-tertiary">
            These come from your VSCode user settings. To edit, run{' '}
            <span className="font-mono text-[11.5px] text-text-secondary">
              Vellum: Settings
            </span>{' '}
            from the command palette — opens the standard VSCode
            settings UI filtered to{' '}
            <span className="font-mono text-[11.5px] text-text-secondary">
              @ext:vellum.vellum-code
            </span>
            .
          </p>
        </div>
      </div>
    </div>
  );
}

function SectionHeading({ children }: { children: React.ReactNode }) {
  return (
    <div className="mb-3 flex items-baseline gap-3">
      <h2 className="vlm-mono-caps !text-text-tertiary">{children}</h2>
      <div className="h-px flex-1 bg-border-faint" />
    </div>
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

  return (
    <article
      className={cn(
        'vlm-surface-card relative overflow-hidden p-3',
        isActive && 'ring-1 ring-text-primary/20'
      )}
    >
      {/* Active edge marker — thin white slab on the left, identical
          idiom to the mode picker's active state. */}
      {isActive && (
        <span
          aria-hidden
          className="absolute inset-y-3 left-0 w-[2px] rounded-r-full"
          style={{
            background: 'linear-gradient(180deg, #ffffff 0%, #d4d4d4 100%)',
            boxShadow: '0 0 8px rgba(255, 255, 255, 0.32)'
          }}
        />
      )}

      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h3 className="font-display text-[13.5px] font-semibold tracking-[-0.01em] text-text-primary">
              {entry.label}
            </h3>
            {entry.free && (
              <span
                className="rounded px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase tracking-[0.14em] tabular-nums"
                style={{
                  background: 'linear-gradient(135deg, #ffffff 0%, #d4d4d4 100%)',
                  color: '#0a0a0a',
                  boxShadow: 'inset 0 0 0 1px rgba(255,255,255,0.55)'
                }}
              >
                Free
              </span>
            )}
            {configured && (
              <span className="inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-[0.14em] text-success">
                <span
                  className="h-1.5 w-1.5 rounded-full bg-success"
                  style={{ boxShadow: '0 0 6px rgba(80,227,194,0.55)' }}
                />
                Connected
              </span>
            )}
            {isActive && (
              <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-text-primary">
                · Active
              </span>
            )}
          </div>
          <p className="mt-0.5 text-[11.5px] leading-relaxed text-text-tertiary">
            {entry.tagline}
          </p>
          {configured && (
            <div className="mt-1 flex items-center gap-2 font-mono text-[9.5px] uppercase tracking-[0.12em] text-text-muted">
              {typeof models?.length === 'number' && (
                <span>{tt('provtab.models', { count: models.length })}</span>
              )}
              {lastValidated !== null && (
                <>
                  <span aria-hidden>·</span>
                  <span>{tt('provtab.validated', { time: relValidated(lastValidated, tt) })}</span>
                </>
              )}
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={() => host.send({ type: 'open-external', url: entry.keyUrl })}
          className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-border-faint px-2 text-[11px] text-text-tertiary transition-colors hover:border-border hover:text-text-secondary"
        >
          Get key
          <ArrowUpRight className="h-3 w-3" />
        </button>
      </div>

      {/* Key field row */}
      <div className="mt-3 flex items-center gap-2">
        <div className="relative flex-1">
          <KeyRound className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-text-muted" />
          <input
            type={revealed ? 'text' : 'password'}
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              if (savingState === 'invalid') setSavingState('idle');
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void onSave();
            }}
            placeholder={
              configured ? 'Replace existing key…' : `Paste ${entry.label} key`
            }
            className="h-8 w-full rounded-md border border-border bg-bg-elevated pl-8 pr-9 text-[12.5px] text-text-primary outline-none placeholder:text-text-muted focus:border-border-strong"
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

        <button
          type="button"
          onClick={() => void onSave()}
          disabled={!draft.trim() || savingState === 'saving'}
          className="vlm-cta h-8 px-3 text-[12px]"
        >
          {savingState === 'saved' ? (
            <>
              <Check className="h-3.5 w-3.5" />
              Saved
            </>
          ) : savingState === 'saving' ? (
            'Checking…'
          ) : savingState === 'invalid' ? (
            'Invalid key'
          ) : (
            'Save'
          )}
        </button>
      </div>

      {/* Footer row — only if a key already exists */}
      {configured && (
        <div className="mt-2 flex items-center justify-between">
          {!isActive ? (
            <button
              type="button"
              onClick={onUseAsActive}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-text-tertiary transition-colors hover:bg-bg-elevated hover:text-text-primary"
            >
              <Zap className="h-3 w-3" />
              Use as active
            </button>
          ) : (
            <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-text-muted">
              Currently active
            </span>
          )}
          <button
            type="button"
            onClick={() => void onDelete()}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-text-tertiary transition-colors hover:bg-bg-elevated hover:text-danger"
          >
            <Trash2 className="h-3 w-3" />
            Remove key
          </button>
        </div>
      )}

      {/* Anthropic 1M context opt-in — only for the Anthropic row with a key */}
      {entry.id === 'anthropic' && configured && (
        <div className="mt-3 flex items-start justify-between gap-3 border-t border-border-faint pt-3">
          <div className="min-w-0">
            <div className="font-mono text-[10px] uppercase tracking-[0.14em] text-text-tertiary">
              1M context window
            </div>
            <p className="mt-1 text-[11px] leading-relaxed text-text-tertiary">
              Use Claude 4 Sonnet/Opus with a 1M-token window. Requires an
              eligible usage tier — if your account lacks 1M access, leave this
              off or requests will overflow the 200k limit.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={oneM}
            aria-label="Toggle 1M context window"
            onClick={toggleOneM}
            className={cn(
              'relative mt-0.5 h-[18px] w-8 shrink-0 rounded-full border transition-colors',
              oneM
                ? 'border-text-primary/40 bg-text-primary/20'
                : 'border-border bg-bg-elevated'
            )}
          >
            <span
              className={cn(
                'absolute top-1/2 h-3 w-3 -translate-y-1/2 rounded-full transition-all',
                oneM ? 'left-[15px] bg-text-primary' : 'left-[2px] bg-text-muted'
              )}
            />
          </button>
        </div>
      )}

      {/* Workspace-scoped key — only available when a workspace is open */}
      {workspacePath && (
        <div className="mt-3 border-t border-border-faint pt-3">
          <button
            type="button"
            onClick={() => setWsScope((s) => !s)}
            className="flex w-full items-center justify-between text-left"
          >
            <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-text-tertiary">
              {wsHasKey ? 'Workspace key configured' : 'Set workspace-only key'}
            </span>
            <span
              className={cn(
                'font-mono text-[10px] uppercase tracking-[0.12em] transition-colors',
                wsScope ? 'text-text-primary' : 'text-text-muted'
              )}
            >
              {wsScope ? '▲' : '▼'}
            </span>
          </button>

          {wsScope && (
            <div className="mt-2 flex flex-col gap-2">
              <p className="text-[11px] leading-relaxed text-text-tertiary">
                This key is stored separately and used only in{' '}
                <code className="rounded bg-bg-elevated px-1 font-mono text-[10.5px] text-text-secondary">
                  {workspacePath.split(/[\\/]/).pop() ?? workspacePath}
                </code>
                . Falls back to the global key when absent.
              </p>
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <KeyRound className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-text-muted" />
                  <input
                    type={wsRevealed ? 'text' : 'password'}
                    value={wsDraft}
                    onChange={(e) => setWsDraft(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') onSaveWsKey(); }}
                    placeholder={wsHasKey ? 'Replace workspace key…' : `Workspace ${entry.label} key`}
                    className="h-8 w-full rounded-md border border-border bg-bg-elevated pl-8 pr-9 text-[12.5px] text-text-primary outline-none placeholder:text-text-muted focus:border-border-strong"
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
                <button
                  type="button"
                  onClick={onSaveWsKey}
                  disabled={!wsDraft.trim() || wsSavingState === 'saving'}
                  className="vlm-cta h-8 px-3 text-[12px]"
                >
                  {wsSavingState === 'saved' ? (
                    <><Check className="h-3.5 w-3.5" />Saved</>
                  ) : wsSavingState === 'saving' ? 'Saving…' : 'Save'}
                </button>
                {wsHasKey && (
                  <button
                    type="button"
                    onClick={onDeleteWsKey}
                    className="inline-flex h-8 items-center gap-1 rounded-md border border-border-faint px-2 text-[11px] text-text-tertiary transition-colors hover:border-border hover:text-danger"
                    title="Remove workspace key"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </article>
  );
}

/* ── Editor tab ───────────────────────────────────────────────────── */

/* ── Workspace tab ────────────────────────────────────────────────── */

function WorkspaceTab() {
  const wsSettings = useWorkspaceSettings((s) => s.settings);
  const workspacePath = useWorkspaceSettings((s) => s.workspacePath);
  const saveSettings = useWorkspaceSettings((s) => s.save);

  // Local draft state so the user can edit without every keystroke writing to disk.
  const [draftProvider, setDraftProvider] = useState<ProviderId | ''>(
    wsSettings.defaultProvider ?? ''
  );
  const [draftModel, setDraftModel] = useState(wsSettings.defaultModel ?? '');
  const [dirty, setDirty] = useState(false);
  const [saved, setSaved] = useState(false);

  // Re-sync drafts when settings load (e.g. workspace changed).
  useEffect(() => {
    setDraftProvider(wsSettings.defaultProvider ?? '');
    setDraftModel(wsSettings.defaultModel ?? '');
    setDirty(false);
  }, [wsSettings.defaultProvider, wsSettings.defaultModel]);

  const onSave = async (): Promise<void> => {
    await saveSettings({
      defaultProvider: draftProvider !== '' ? draftProvider : undefined,
      defaultModel: draftModel !== '' ? draftModel : undefined,
    });
    setDirty(false);
    setSaved(true);
    setTimeout(() => setSaved(false), 1400);
  };

  const onReset = async (): Promise<void> => {
    await saveSettings({
      defaultProvider: undefined,
      defaultModel: undefined,
      defaultMode: undefined,
    });
    setDraftProvider('');
    setDraftModel('');
    setDirty(false);
  };

  const mark = (): void => setDirty(true);

  if (!workspacePath) {
    return (
      <div className="flex h-full items-center justify-center">
        <p className="text-[12px] text-text-tertiary">
          Open a workspace to configure workspace-scoped defaults.
        </p>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-[800px]">
        <SectionHeading>Workspace Defaults</SectionHeading>
        <p className="mb-5 text-[12px] leading-relaxed text-text-tertiary">
          Override the global provider, model, and mode for{' '}
          <code className="rounded bg-bg-elevated px-1 font-mono text-[11px] text-text-secondary">
            {workspacePath.split(/[\\/]/).pop() ?? workspacePath}
          </code>
          . These override the global last-used settings when this workspace is
          active. Leave a field at <em>Use global</em> to inherit the app-wide default.
        </p>

        <div className="flex flex-col gap-4">
          {/* Default provider */}
          <div className="vlm-settings-row">
            <div className="min-w-0 flex-1 pr-6">
              <div className="vlm-settings-row-label">Default provider</div>
              <div className="vlm-settings-row-desc">
                Active provider when this workspace opens.
              </div>
            </div>
            <select
              value={draftProvider}
              onChange={(e) => { setDraftProvider(e.target.value as ProviderId | ''); mark(); }}
              className="h-8 rounded-md border border-border bg-bg-elevated px-2 text-[12.5px] text-text-primary outline-none focus:border-border-strong"
            >
              <option value="">Use global</option>
              {PROVIDERS.map((p) => (
                <option key={p.id} value={p.id}>{p.label}</option>
              ))}
            </select>
          </div>

          {/* Default model */}
          <div className="vlm-settings-row">
            <div className="min-w-0 flex-1 pr-6">
              <div className="vlm-settings-row-label">Default model</div>
              <div className="vlm-settings-row-desc">
                Model id used when this workspace opens (e.g.{' '}
                <code className="font-mono text-[10.5px]">claude-opus-4-7</code>).
              </div>
            </div>
            <input
              type="text"
              value={draftModel}
              onChange={(e) => { setDraftModel(e.target.value); mark(); }}
              placeholder="Use global"
              className="h-8 w-44 rounded-md border border-border bg-bg-elevated px-2.5 text-[12.5px] text-text-primary outline-none placeholder:text-text-muted focus:border-border-strong"
            />
          </div>

        </div>

        {/* Action row */}
        <div className="mt-6 flex items-center gap-2">
          <button
            type="button"
            onClick={onSave}
            disabled={!dirty}
            className="vlm-cta h-8 px-4 text-[12px] disabled:opacity-40"
          >
            {saved ? <><Check className="h-3.5 w-3.5" />Saved</> : 'Save'}
          </button>
          {(wsSettings.defaultProvider || wsSettings.defaultModel || wsSettings.defaultMode) && (
            <button
              type="button"
              onClick={onReset}
              className="inline-flex items-center gap-1.5 rounded-md border border-border-faint px-3 py-1.5 text-[11.5px] text-text-tertiary transition-colors hover:border-border hover:text-text-primary"
            >
              <RotateCcw className="h-3 w-3" />
              Clear overrides
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

