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
import { useEditorSettings } from '@/stores/editor-settings';
import { PROVIDERS, type ProviderEntry } from '@/lib/providers';
import { MODES } from '@/lib/types';
import type { ProviderId, ModeId } from '@/lib/types';
import { BrandMark } from './BrandMark';
import { MemoryTab } from './settings/MemoryTab';
import { RulesTab } from './settings/RulesTab';
import { HooksTab } from './settings/HooksTab';
import { SnippetsTab } from './settings/SnippetsTab';
import { TerminalTab } from './settings/TerminalTab';
import { IndexTab } from './settings/IndexTab';
import { WebTab } from './settings/WebTab';
import { MCPTab } from './settings/MCPTab';
import { DNATab } from './settings/DNATab';
import { SkillsTab } from './settings/SkillsTab';
import { TabTab } from './settings/TabTab';
import { AuditTab } from './settings/AuditTab';
import { ArchitectureTab } from './settings/ArchitectureTab';
import { RecipesTab } from './settings/RecipesTab';
import { SettingsLayout, type SettingsGroup } from './settings/SettingsLayout';
import { GeneralSection } from './settings/GeneralSection';
import { AppearanceSection } from './settings/AppearanceSection';
import { AccountSection } from './settings/AccountSection';
import { CrashLogSection } from './settings/CrashLogSection';
import { PermissionRulesSection } from './settings/PermissionRulesSection';
import { PrivacySection } from './settings/PrivacySection';
import { LLMAuditSection } from './settings/LLMAuditSection';
import { MarketplaceBrowser } from './marketplace/MarketplaceBrowser';
import { PluginManagerSection } from './settings/PluginManagerSection';
import { OrgPolicySection } from './settings/OrgPolicySection';
import { SpendLimitsSection } from './settings/SpendLimitsSection';
import { AgentsTab } from './settings/AgentsTab';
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
  | 'editor'
  | 'tab'
  | 'snippets'
  | 'mcp'
  | 'web'
  | 'hooks'
  | 'terminal'
  | 'architecture'
  | 'audit'
  | 'dna'
  | 'index'
  | 'crashes'
  | 'permission-rules'
  | 'privacy'
  | 'llm-audit'
  | 'marketplace'
  | 'plugins'
  | 'extensions'
  | 'org-policy'
  | 'spend-limits';

const GROUPS: SettingsGroup[] = [
  {
    heading: 'GENERAL',
    sections: [
      { id: 'account',      label: 'Account' },
      { id: 'general',      label: 'General' },
      { id: 'appearance',   label: 'Appearance' },
      { id: 'privacy',      label: 'Privacy' },
      { id: 'spend-limits', label: 'Spend Limits' },
    ]
  },
  {
    heading: 'AI',
    sections: [
      { id: 'providers', label: 'Providers' },
      { id: 'workspace', label: 'Workspace' },
      { id: 'memory',    label: 'Memory' },
      { id: 'rules',     label: 'Rules' },
      { id: 'agents',    label: 'Agents' },
      { id: 'skills',    label: 'Skills' },
      { id: 'recipes',   label: 'Recipes' },
    ]
  },
  {
    heading: 'EDITOR',
    sections: [
      { id: 'editor',   label: 'Editor' },
      { id: 'tab',      label: 'Tab AC' },
      { id: 'snippets', label: 'Snippets' },
    ]
  },
  {
    heading: 'INTEGRATIONS',
    sections: [
      { id: 'plugins',     label: 'Plugins' },
      { id: 'mcp',         label: 'MCP' },
      { id: 'web',         label: 'Web' },
      { id: 'hooks',       label: 'Hooks' },
      { id: 'terminal',    label: 'Terminal' },
    ]
  },
  {
    heading: 'QUALITY',
    sections: [
      { id: 'architecture',    label: 'Architecture' },
      { id: 'audit',           label: 'Audit' },
      { id: 'llm-audit',       label: 'LLM Audit' },
      { id: 'crashes',         label: 'Crash Log' },
      { id: 'dna',             label: 'DNA' },
      { id: 'index',           label: 'Index' },
      { id: 'permission-rules', label: 'Permission Rules' },
      { id: 'org-policy',      label: 'Org Policy' },
    ]
  }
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
export function SettingsContent({ onClose, initialTab }: SettingsContentProps) {
  const [activeId, setActiveId] = useState<SettingsTab>(() => {
    const hash = window.location.hash.replace('#', '') as SettingsTab;
    const allIds = GROUPS.flatMap((g) => g.sections.map((s) => s.id)) as SettingsTab[];
    if (allIds.includes(hash)) return hash;
    if (initialTab) return initialTab;
    return 'general';
  });
  const [searchQuery, setSearchQuery] = useState('');

  // Keep URL hash in sync so deep-linking works
  useEffect(() => {
    window.location.hash = activeId;
    return () => {
      history.replaceState(null, '', window.location.pathname + window.location.search);
    };
  }, [activeId]);

  return (
    <div className="flex h-full flex-col overflow-hidden bg-bg-base">
      {/* Compact settings header */}
      <header className="flex h-9 shrink-0 items-center gap-2 border-b border-border-faint px-3">
        <span className="font-mono text-[10px] uppercase tracking-[0.18em] text-text-tertiary">
          Vellum Settings
        </span>
        <div className="flex-1" />
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-6 items-center rounded px-2 text-[11px] text-text-tertiary transition-colors hover:bg-bg-elevated hover:text-text-primary"
            aria-label="Close settings tab"
          >
            Done
          </button>
        )}
      </header>

      <SettingsLayout
        groups={GROUPS}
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
        {activeId === 'editor'     && <EditorTab />}
        {activeId === 'snippets'   && <SnippetsTab />}
        {activeId === 'terminal'   && <TerminalTab />}
        {activeId === 'index'      && <IndexTab />}
        {activeId === 'web'        && <WebTab />}
        {activeId === 'mcp'        && <MCPTab />}
        {activeId === 'dna'        && <DNATab />}
        {activeId === 'skills'     && <SkillsTab />}
        {activeId === 'agents'     && <AgentsTab />}
        {activeId === 'tab'        && <TabTab />}
        {activeId === 'audit'        && <AuditTab />}
        {activeId === 'crashes'      && <CrashLogSection />}
        {activeId === 'architecture'    && <ArchitectureTab />}
        {activeId === 'recipes'         && <RecipesTab />}
        {activeId === 'permission-rules' && <PermissionRulesSection />}
        {activeId === 'privacy'          && <PrivacySection />}
        {activeId === 'llm-audit'        && <LLMAuditSection />}
        {(activeId === 'plugins' || activeId === 'marketplace' || activeId === 'extensions') && (
          <div className="flex flex-col gap-6">
            <PluginManagerSection />
            <MarketplaceBrowser />
          </div>
        )}
        {activeId === 'org-policy'       && <OrgPolicySection />}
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
        className="vlm-settings-modal relative flex w-full max-w-[1080px] h-[82vh] max-h-[840px] min-h-[420px] flex-col overflow-hidden rounded-2xl border border-border-default bg-bg-base"
      >
        {/* Header with close button */}
        <header className="flex h-11 shrink-0 items-center gap-2 border-b border-border-faint px-3">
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
      <div className="w-full max-w-[640px]">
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
  const [savingState, setSavingState] = useState<'idle' | 'saving' | 'saved'>('idle');
  // Workspace-scoped key toggle state
  const [wsScope, setWsScope] = useState(false);
  const [wsDraft, setWsDraft] = useState('');
  const [wsRevealed, setWsRevealed] = useState(false);
  const [wsSavingState, setWsSavingState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [wsHasKey, setWsHasKey] = useState(false);
  const wsSettings = useWorkspaceSettings((s) => s.settings);
  const setModel = useChat((s) => s.setModel);
  const clearProviderModels = useChat((s) => s.clearProviderModels);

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

  const onSave = (): void => {
    if (!draft.trim()) return;
    setSavingState('saving');
    // Local store update so ModelPicker / agent context flips immediately.
    setModel(entry.id, entry.defaultModel);
    // Invalidate any previously-cached model list for this provider —
    // the new key may grant access to a different catalogue, and we
    // don't want the picker to keep showing stale models.
    clearProviderModels(entry.id);
    host.send({ type: 'set-api-key', provider: entry.id, key: draft.trim() });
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
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') onSave();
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
          onClick={onSave}
          disabled={!draft.trim() || savingState === 'saving'}
          className="vlm-cta h-8 px-3 text-[12px]"
        >
          {savingState === 'saved' ? (
            <>
              <Check className="h-3.5 w-3.5" />
              Saved
            </>
          ) : savingState === 'saving' ? (
            'Saving…'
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

function ToggleRow({
  label,
  description,
  checked,
  onChange
}: {
  label: string;
  description?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div className="vlm-settings-row">
      <div className="min-w-0 flex-1 pr-6">
        <div className="vlm-settings-row-label">{label}</div>
        {description && (
          <div className="vlm-settings-row-desc">{description}</div>
        )}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        onClick={() => onChange(!checked)}
        className="vlm-toggle"
        data-checked={checked ? 'true' : 'false'}
      >
        <span className="vlm-toggle-thumb" data-checked={checked ? 'true' : 'false'} />
      </button>
    </div>
  );
}

function NumberRow({
  label,
  description,
  value,
  min,
  max,
  onChange
}: {
  label: string;
  description?: string;
  value: number;
  min: number;
  max: number;
  onChange: (v: number) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-2.5">
      <div className="min-w-0 flex-1">
        <div className="text-[13px] font-medium text-text-primary">{label}</div>
        {description && (
          <div className="mt-0.5 text-[11.5px] text-text-tertiary">{description}</div>
        )}
      </div>
      <input
        type="number"
        min={min}
        max={max}
        value={value}
        onChange={(e) => {
          const n = parseInt(e.target.value, 10);
          if (!isNaN(n)) onChange(n);
        }}
        className="h-7 w-16 rounded-md border border-border bg-bg-elevated px-2 text-center text-[12.5px] text-text-primary outline-none focus:border-border-strong"
      />
    </div>
  );
}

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
  const [draftMode, setDraftMode] = useState<ModeId | ''>(
    wsSettings.defaultMode ?? ''
  );
  const [dirty, setDirty] = useState(false);
  const [saved, setSaved] = useState(false);

  // Re-sync drafts when settings load (e.g. workspace changed).
  useEffect(() => {
    setDraftProvider(wsSettings.defaultProvider ?? '');
    setDraftModel(wsSettings.defaultModel ?? '');
    setDraftMode(wsSettings.defaultMode ?? '');
    setDirty(false);
  }, [wsSettings.defaultProvider, wsSettings.defaultModel, wsSettings.defaultMode]);

  const onSave = async (): Promise<void> => {
    await saveSettings({
      defaultProvider: draftProvider !== '' ? draftProvider : undefined,
      defaultModel: draftModel !== '' ? draftModel : undefined,
      defaultMode: draftMode !== '' ? draftMode : undefined,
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
    setDraftMode('');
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
      <div className="w-full max-w-[560px]">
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

          {/* Default mode */}
          <div className="vlm-settings-row">
            <div className="min-w-0 flex-1 pr-6">
              <div className="vlm-settings-row-label">Default mode</div>
              <div className="vlm-settings-row-desc">
                Agent mode applied when this workspace opens.
              </div>
            </div>
            <select
              value={draftMode}
              onChange={(e) => { setDraftMode(e.target.value as ModeId | ''); mark(); }}
              className="h-8 rounded-md border border-border bg-bg-elevated px-2 text-[12.5px] text-text-primary outline-none focus:border-border-strong"
            >
              <option value="">Use global</option>
              {MODES.map((m) => (
                <option key={m.id} value={m.id}>{m.label}</option>
              ))}
            </select>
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

function EditorTab() {
  const {
    stickyScroll,             setStickyScroll,
    inlineBlame,              setInlineBlame,
    minimap,                  setMinimap,
    wordWrap,                 setWordWrap,
    bracketPairColorization,  setBracketPairColorization,
    fontSize,                 setFontSize,
    tabSize,                  setTabSize,
    showCoverageHeatmap,      setShowCoverageHeatmap
  } = useEditorSettings();

  return (
    <div className="w-full max-w-[640px]">
      <SectionHeading>Display</SectionHeading>
      <div className="vlm-settings-card">
        <ToggleRow
          label="Sticky Scroll"
          description="Pin scope headers (functions, classes) at the top of the viewport while scrolling."
          checked={stickyScroll}
          onChange={setStickyScroll}
        />
        <ToggleRow
          label="Minimap"
          description="Show a code overview minimap on the right edge of the editor. Toggle quickly with the map chip (bottom-right) or Ctrl+K M."
          checked={minimap}
          onChange={setMinimap}
        />
        <ToggleRow
          label="Word Wrap"
          description="Wrap long lines at the viewport edge instead of scrolling horizontally. Toggle with Ctrl+K Z or the wrap chip (bottom-right)."
          checked={wordWrap}
          onChange={setWordWrap}
        />
        <ToggleRow
          label="Bracket Pair Colorization"
          description="Colour-match nested brackets, braces, and parentheses at up to 5 nesting levels."
          checked={bracketPairColorization}
          onChange={setBracketPairColorization}
        />
      </div>

      <div className="mt-6">
        <SectionHeading>Git</SectionHeading>
        <div className="vlm-settings-card">
          <ToggleRow
            label="Inline Blame"
            description="Show the last commit author and summary on the active cursor line. Toggle with Ctrl+K B."
            checked={inlineBlame}
            onChange={setInlineBlame}
          />
        </div>
      </div>

      <div className="mt-6">
        <SectionHeading>Coverage</SectionHeading>
        <div className="vlm-settings-card">
          <ToggleRow
            label="Coverage Heatmap"
            description="Colour-code each line with a gutter strip — green (covered), red (uncovered), yellow (partial). Requires a coverage report under coverage/ (run jest --coverage or equivalent)."
            checked={showCoverageHeatmap}
            onChange={setShowCoverageHeatmap}
          />
        </div>
      </div>

      <div className="mt-6">
        <SectionHeading>Keyboard</SectionHeading>
        <div className="vlm-settings-card">
          <div className="vlm-editor-kb-grid">
            <span className="vlm-editor-kb-label">Find in file</span>
            <kbd className="vlm-editor-kbd">Ctrl+F</kbd>
            <span className="vlm-editor-kb-label">Find &amp; Replace</span>
            <kbd className="vlm-editor-kbd">Ctrl+H</kbd>
            <span className="vlm-editor-kb-label">Toggle minimap</span>
            <kbd className="vlm-editor-kbd">Ctrl+K M</kbd>
            <span className="vlm-editor-kb-label">Toggle word wrap</span>
            <kbd className="vlm-editor-kbd">Ctrl+K Z</kbd>
            <span className="vlm-editor-kb-label">Toggle inline blame</span>
            <kbd className="vlm-editor-kbd">Ctrl+K B</kbd>
            <span className="vlm-editor-kb-label">Multi-cursor — column down</span>
            <kbd className="vlm-editor-kbd">Ctrl+Alt+↓</kbd>
            <span className="vlm-editor-kb-label">Multi-cursor — column up</span>
            <kbd className="vlm-editor-kbd">Ctrl+Alt+↑</kbd>
            <span className="vlm-editor-kb-label">Multi-cursor — click</span>
            <kbd className="vlm-editor-kbd">Alt+Click</kbd>
            <span className="vlm-editor-kb-label">Inline AI edit</span>
            <kbd className="vlm-editor-kbd">Ctrl+K</kbd>
          </div>
        </div>
      </div>

      <div className="mt-6">
        <SectionHeading>Typography &amp; Formatting</SectionHeading>
        <div className="vlm-settings-card">
          <NumberRow
            label="Font Size"
            description="Editor font size in pixels (10–20)."
            value={fontSize}
            min={10}
            max={20}
            onChange={setFontSize}
          />
          <NumberRow
            label="Tab Size"
            description="Number of spaces per indentation level (1–8)."
            value={tabSize}
            min={1}
            max={8}
            onChange={setTabSize}
          />
        </div>
      </div>
    </div>
  );
}
