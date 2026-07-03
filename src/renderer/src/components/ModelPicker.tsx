import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, KeyRound, Search, Wrench } from 'lucide-react';
import { cn } from '@/lib/cn';
import { host, type ModelMetadataMsg } from '@/lib/host';
import { useChat } from '@/stores/chat';
import type { ProviderId } from '@/lib/types';
import { Popover } from './Popover';
import { useT } from '@/i18n';

const PROVIDER_LABEL: Record<ProviderId, string> = {
  anthropic: 'Anthropic',
  openai: 'OpenAI',
  google: 'Google',
  openrouter: 'OpenRouter',
  groq: 'Groq',
  deepseek: 'DeepSeek',
  ollama: 'Ollama'
};

/** Single-letter sigil for compact-mode trigger, where the full
 *  provider name plus model id wouldn't fit. */
const PROVIDER_SIGIL: Record<ProviderId, string> = {
  anthropic: 'A',
  openai: 'O',
  google: 'G',
  openrouter: 'R',
  groq: 'Q',
  deepseek: 'D',
  ollama: 'L'
};

/** Tab order in the provider rail. Configured providers still sort first at
 *  render time so the user's own keys lead, but this fixes a stable order for
 *  the rest so the rail doesn't reshuffle between opens. */
const ALL_PROVIDERS: ProviderId[] = [
  'anthropic',
  'openai',
  'google',
  'openrouter',
  'deepseek',
  'groq',
  'ollama'
];

const RECENTS_KEY = 'vellum.model.recents';
const RECENTS_MAX = 5;

interface RecentModel {
  provider: ProviderId;
  id: string;
  name: string;
}

function loadRecents(): RecentModel[] {
  try {
    const raw = localStorage.getItem(RECENTS_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw) as RecentModel[];
    return Array.isArray(arr) ? arr.filter((r) => r && r.provider && r.id).slice(0, RECENTS_MAX) : [];
  } catch {
    return [];
  }
}

function recordRecent(entry: RecentModel): RecentModel[] {
  const prev = loadRecents().filter((r) => !(r.provider === entry.provider && r.id === entry.id));
  const next = [entry, ...prev].slice(0, RECENTS_MAX);
  try {
    localStorage.setItem(RECENTS_KEY, JSON.stringify(next));
  } catch {
    /* storage unavailable — recents are best-effort */
  }
  return next;
}

interface Props {
  className?: string;
  /** When true, the trigger collapses to a sigil + short id. Used by
   *  the chat input when the host panel is too narrow to fit the full
   *  layout without truncating into illegibility. */
  compact?: boolean;
}

/**
 * Model picker — a provider rail on top, the selected provider's catalogue
 * below. Every provider is browsable (the catalogue is static, so it lists
 * even without a key); picking a model from a provider you haven't configured
 * routes you to Settings to add the key first. This makes the full model reach
 * discoverable without dumping 300+ rows into one list.
 *
 * The popover layer is the shared `Popover` primitive — all viewport math,
 * lazy-content reflow, and outside-click closing lives there.
 */
function ModelPickerInner({ className, compact = false }: Props) {
  const tt = useT();
  const provider = useChat((s) => s.provider);
  const model = useChat((s) => s.model);
  const setModel = useChat((s) => s.setModel);
  const modelsByProvider = useChat((s) => s.modelsByProvider);
  const configuredProviders = useChat((s) => s.configuredProviders);
  const workspaceRoot = useChat((s) => s.workspaceRoot);

  const [open, setOpen] = useState(false);
  // Which provider's catalogue is on screen. Independent of the session's
  // active provider — the user can browse OpenAI while still on Anthropic.
  const [viewProvider, setViewProvider] = useState<ProviderId>(provider);
  // The provider chooser is a collapsible sheet inside the popover rather than
  // a horizontal rail — a rail forced side-scrolling once every provider was
  // shown. Closed by default; opening it swaps the model list for the provider
  // list in the same space, so it scales to any number of providers.
  const [providerMenuOpen, setProviderMenuOpen] = useState(false);
  const [query, setQuery] = useState('');
  // Keyboard-navigation cursor over the visible model list.
  const [activeIdx, setActiveIdx] = useState(0);
  const [recents, setRecents] = useState<RecentModel[]>(() => loadRecents());
  const [hasWorkspaceKey, setHasWorkspaceKey] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  // Configured providers lead the rail, the rest follow in canonical order.
  const railProviders = useMemo<ProviderId[]>(() => {
    const configured = ALL_PROVIDERS.filter((p) => configuredProviders.includes(p));
    const rest = ALL_PROVIDERS.filter((p) => !configuredProviders.includes(p));
    return [...configured, ...rest];
  }, [configuredProviders]);

  // Detect whether the active provider has a workspace-scoped key override.
  // The picker shows a tiny "ws" badge in that case so the user knows the
  // current request will use a different key than the one configured globally.
  useEffect(() => {
    if (!workspaceRoot) { setHasWorkspaceKey(false); return; }
    const api = window.api?.secrets?.listWorkspaceKeys;
    if (!api) { setHasWorkspaceKey(false); return; }
    let cancelled = false;
    void api(workspaceRoot)
      .then((keyed) => {
        if (!cancelled) setHasWorkspaceKey(keyed.includes(provider));
      })
      .catch(() => { /* listing failed — assume no ws key */ });
    return () => { cancelled = true; };
  }, [workspaceRoot, provider]);

  // On open, snap the view back to the active provider and focus search.
  useEffect(() => {
    if (!open) return;
    setViewProvider(provider);
    requestAnimationFrame(() => searchRef.current?.focus());
  }, [open, provider]);

  // Lazy-fetch the viewed provider's catalogue whenever it isn't cached.
  useEffect(() => {
    if (!open) return;
    if (!modelsByProvider[viewProvider]) host.send({ type: 'list-models', provider: viewProvider });
  }, [open, viewProvider, modelsByProvider]);

  // Reset the query + provider sheet on close, and the query when switching
  // provider.
  useEffect(() => {
    if (!open) { setQuery(''); setProviderMenuOpen(false); }
  }, [open]);
  useEffect(() => {
    setQuery('');
  }, [viewProvider]);

  const catalogue = modelsByProvider[viewProvider];
  const loading = open && !catalogue;
  const isViewConfigured = configuredProviders.includes(viewProvider);

  const filtered = useMemo(() => {
    if (!catalogue) return [];
    const needle = query.trim().toLowerCase();
    if (!needle) return catalogue;
    return catalogue.filter(
      (m) =>
        m.id.toLowerCase().includes(needle) ||
        m.displayName.toLowerCase().includes(needle)
    );
  }, [catalogue, query]);

  // Cap rendered items. OpenRouter ships 300+ models — DOM-rendering all of
  // them spikes paint time and (worse) makes Popover's ResizeObserver thrash
  // because the list height keeps recomputing. Show 60 visible; user can
  // search / "Show more" to reveal the rest.
  const MAX_RENDERED = 60;
  const [showAll, setShowAll] = useState(false);
  const visible = useMemo(
    () => (showAll || filtered.length <= MAX_RENDERED ? filtered : filtered.slice(0, MAX_RENDERED)),
    [filtered, showAll]
  );
  const hiddenCount = filtered.length - visible.length;

  useEffect(() => {
    setShowAll(false);
  }, [open, query, viewProvider]);

  // Keyboard cursor resets to the top whenever the visible set changes.
  useEffect(() => {
    setActiveIdx(0);
  }, [open, query, viewProvider, providerMenuOpen]);

  // Keep the highlighted row in view as the cursor moves.
  const activeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: 'nearest' });
  }, [activeIdx]);

  const recentsForView = recents.filter((r) => configuredProviders.includes(r.provider));

  const activeModel = modelsByProvider[provider]?.find((m) => m.id === model);
  const triggerLabel = activeModel?.displayName ?? model;

  const commit = (p: ProviderId, id: string, name: string): void => {
    setRecents(recordRecent({ provider: p, id, name }));
    // setModel switches both provider and model in the store; change-model
    // carries the provider so the session re-resolves the right key.
    setModel(p, id);
    host.send({ type: 'change-model', provider: p, model: id });
    setOpen(false);
  };

  const pick = (m: ModelMetadataMsg): void => {
    if (!isViewConfigured) {
      // Can't run a provider without a key — send them to add it first.
      openProviderSettings();
      return;
    }
    commit(viewProvider, m.id, m.displayName);
  };

  const pickRecent = (r: RecentModel): void => {
    // A recent can point at any provider; if its key was since removed, just
    // switch the view there so the user sees the add-key prompt.
    if (!configuredProviders.includes(r.provider)) {
      setViewProvider(r.provider);
      return;
    }
    commit(r.provider, r.id, r.name);
  };

  const openProviderSettings = (): void => {
    setOpen(false);
    window.dispatchEvent(new CustomEvent('vlm:open-settings', { detail: { tab: 'providers' } }));
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((o) => !o)}
        data-tour="model"
        title={`${PROVIDER_LABEL[provider]} · ${triggerLabel}`}
        className={cn(
          'vlm-ctx-pill min-w-0',
          compact ? 'vlm-ctx-pill--icon shrink-0' : 'max-w-[260px]',
          className
        )}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <span aria-hidden className="vlm-ctx-pill__sigil">
          {PROVIDER_SIGIL[provider]}
        </span>
        {hasWorkspaceKey && (
          <span
            aria-label={tt('picker.wsKeyAria')}
            title={tt('picker.wsKeyTitle')}
            className="font-mono text-[9px] font-bold uppercase tracking-[0.08em] text-text-tertiary"
          >
            ws
          </span>
        )}
        {!compact && (
          <span className="vlm-ctx-pill__label text-text-secondary">
            {shortenModelId(triggerLabel)}
          </span>
        )}
        <ChevronDown
          className={cn(
            'h-3 w-3 shrink-0 text-text-tertiary transition-transform duration-200',
            open && 'rotate-180'
          )}
        />
      </button>

      <Popover
        open={open}
        onOpenChange={setOpen}
        anchorEl={triggerRef.current}
        side="top"
        align="start"
        width={320}
        maxHeight={440}
      >
        {/* Provider selector — one row that expands into the full provider
            list in place. No horizontal scroll. */}
        <button
          type="button"
          onClick={() => setProviderMenuOpen((o) => !o)}
          className="flex shrink-0 items-center gap-2 px-3 py-2.5 transition-colors hover:bg-[var(--vlm-soft-bg-hover)]"
          style={{ borderBottom: '1px solid var(--vlm-soft-border)' }}
        >
          <span aria-hidden className="vlm-ctx-pill__sigil">{PROVIDER_SIGIL[viewProvider]}</span>
          <span className="text-[12.5px] font-medium text-text-primary">
            {PROVIDER_LABEL[viewProvider] ?? viewProvider}
          </span>
          {isViewConfigured && (
            <span
              aria-hidden
              className="h-1 w-1 rounded-full"
              style={{ background: 'var(--success)' }}
            />
          )}
          <ChevronDown
            className={cn(
              'ml-auto h-3.5 w-3.5 shrink-0 text-text-tertiary transition-transform duration-200',
              providerMenuOpen && 'rotate-180'
            )}
          />
        </button>

        {providerMenuOpen ? (
          /* Provider list — replaces the model list while choosing. */
          <div className="min-h-0 flex-1 overflow-y-auto py-1">
            {railProviders.map((p) => {
              const isView = p === viewProvider;
              const isConfigured = configuredProviders.includes(p);
              return (
                <button
                  key={p}
                  type="button"
                  onClick={() => { setViewProvider(p); setProviderMenuOpen(false); }}
                  className={cn('vlm-popover-item w-full items-center', isView && 'is-active')}
                >
                  {isView && <span aria-hidden className="vlm-popover-item-accent" />}
                  <span aria-hidden className="vlm-ctx-pill__sigil">{PROVIDER_SIGIL[p]}</span>
                  <span className="flex-1 text-[12.5px] text-text-primary">{PROVIDER_LABEL[p]}</span>
                  {isConfigured ? (
                    <span className="font-mono text-[9px] uppercase tracking-[0.16em] text-text-muted">
                      {(modelsByProvider[p]?.length ?? 0) || ''}
                    </span>
                  ) : (
                    <KeyRound className="h-3 w-3 text-text-muted" aria-label={tt('picker.addKey', { provider: PROVIDER_LABEL[p] ?? p })} />
                  )}
                </button>
              );
            })}
          </div>
        ) : (
        <>
        {/* Search header — minimal hairline */}
        <div
          className="flex shrink-0 items-center gap-2 px-3 py-2"
          style={{ borderBottom: '1px solid var(--vlm-soft-border)' }}
        >
          <Search className="h-3 w-3 shrink-0 text-text-muted" />
          <input
            ref={searchRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActiveIdx((i) => Math.min(visible.length - 1, i + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActiveIdx((i) => Math.max(0, i - 1));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                const m = visible[activeIdx];
                if (m) pick(m);
              }
            }}
            placeholder={tt('picker.search', { provider: PROVIDER_LABEL[viewProvider] ?? viewProvider })}
            className="flex-1 bg-transparent text-[12px] text-text-primary outline-none placeholder:text-text-muted"
          />
          <span className="font-mono text-[9.5px] uppercase tracking-[0.16em] text-text-muted">
            {filtered.length}
          </span>
        </div>

        {/* Recents — cross-provider quick jump, only with an empty query. */}
        {!query && recentsForView.length > 0 && (
          <div className="shrink-0 border-b border-[var(--vlm-soft-border)] py-1">
            <div className="px-3 pb-0.5 pt-1 font-mono text-[9px] uppercase tracking-[0.16em] text-text-muted">
              {tt('picker.recent')}
            </div>
            {recentsForView.map((r) => (
              <button
                key={`${r.provider}:${r.id}`}
                type="button"
                onClick={() => pickRecent(r)}
                className="vlm-popover-item w-full items-center"
              >
                <span aria-hidden className="vlm-ctx-pill__sigil">{PROVIDER_SIGIL[r.provider]}</span>
                <span className="min-w-0 flex-1 truncate text-[12.5px] text-text-primary">{r.name}</span>
                <span className="shrink-0 font-mono text-[9px] uppercase tracking-[0.14em] text-text-muted">
                  {PROVIDER_LABEL[r.provider] ?? r.provider}
                </span>
              </button>
            ))}
          </div>
        )}

        {/* Scrollable list */}
        <div className="min-h-0 flex-1 overflow-y-auto py-1">
          {loading && (
            <div className="px-3 py-6 text-center text-[11.5px] text-text-muted">
              {tt('picker.loading')}
            </div>
          )}
          {!loading && filtered.length === 0 && (
            <div className="px-3 py-6 text-center text-[11.5px] text-text-muted">
              {tt('picker.noMatches')}
            </div>
          )}
          {visible.map((m, idx) => {
            const isActive = m.id === model && viewProvider === provider;
            const isCursor = idx === activeIdx;
            return (
              <button
                key={m.id}
                ref={isCursor ? activeRef : undefined}
                type="button"
                onClick={() => pick(m)}
                onMouseEnter={() => setActiveIdx(idx)}
                className={cn(
                  'vlm-popover-item w-full items-center',
                  isActive && 'is-active',
                  isCursor && 'bg-[var(--vlm-soft-bg-hover)]'
                )}
              >
                {isActive && <span aria-hidden className="vlm-popover-item-accent" />}
                <div className="min-w-0 flex-1">
                  <div className="vlm-popover-item-label truncate">{m.displayName}</div>
                  <div className="vlm-popover-item-tagline truncate font-mono">{m.id}</div>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-0.5">
                  {m.freeTier ? (
                    <span
                      className="rounded-md px-1.5 py-[1px] font-mono text-[8.5px] font-semibold uppercase tracking-[0.14em] tabular-nums"
                      style={{
                        background: 'rgba(255, 255, 255, 0.10)',
                        color: 'var(--text-primary)',
                      }}
                    >
                      {tt('picker.free')}
                    </span>
                  ) : Number.isFinite(m.inputCostPerMTok) ? (
                    <span className="font-mono text-[9.5px] text-text-muted tabular-nums">
                      ${m.inputCostPerMTok.toFixed(2)}/M
                    </span>
                  ) : null}
                  <div className="flex items-center gap-1">
                    {m.supportsFunctionCalling && (
                      <Wrench
                        className="h-2.5 w-2.5 text-text-muted"
                        aria-label={tt('picker.toolUse')}
                      />
                    )}
                    <span className="font-mono text-[9px] text-text-muted tabular-nums">
                      {ctxLabel(m.contextWindow)}
                    </span>
                  </div>
                </div>
              </button>
            );
          })}
          {hiddenCount > 0 && (
            <button
              type="button"
              onClick={() => setShowAll(true)}
              className="mx-1 mt-1 flex w-[calc(100%-8px)] items-center justify-center gap-1 rounded-lg px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.14em] text-text-muted transition-colors hover:bg-[var(--vlm-soft-bg-hover)] hover:text-text-secondary"
            >
              {tt('hub.showMore', { count: hiddenCount })}
            </button>
          )}
        </div>

        {/* When browsing a provider with no key, models can't run — offer to
            add the key instead of letting a pick silently fail. */}
        {!isViewConfigured && (
          <button
            type="button"
            onClick={openProviderSettings}
            className="flex w-full shrink-0 items-center gap-2 px-3 py-2 text-[11.5px] text-text-tertiary transition-colors hover:text-text-secondary"
            style={{ borderTop: '1px solid var(--vlm-soft-border)' }}
          >
            <KeyRound className="h-3 w-3 shrink-0" />
            {tt('picker.addKey', { provider: PROVIDER_LABEL[viewProvider] ?? viewProvider })}
          </button>
        )}
        </>
        )}
      </Popover>
    </>
  );
}

// Subscribes only to provider/model store slices — memoise so a composer
// keystroke (which re-renders ChatInput) doesn't re-run the picker.
export const ModelPicker = memo(ModelPickerInner);

function shortenModelId(s: string): string {
  // Many provider catalogues prefix the org/family ("openai/gpt-4o",
  // "anthropic/claude-sonnet-4-6"). When we display in the trigger we
  // strip the prefix to save space — the provider sigil already
  // communicates which org owns the model.
  const slash = s.indexOf('/');
  return slash > 0 ? s.slice(slash + 1) : s;
}

function ctxLabel(n: number): string {
  if (n >= 1_000_000) return `${Math.round(n / 100_000) / 10}M`;
  if (n >= 1000) return `${Math.round(n / 1000)}k`;
  return `${n}`;
}
