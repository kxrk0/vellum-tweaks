import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, KeyRound, Search } from 'lucide-react';
import { cn } from '@/lib/cn';
import { host, type ModelMetadataMsg } from '@/lib/host';
import { useChat } from '@/stores/chat';
import type { ProviderId } from '@/lib/types';
import { Popover } from './Popover';
import { useT } from '@/i18n';
import { useOrgAllows, lockReason } from '@/hooks/useOrgAllows';
import { toast } from '@/lib/toast';
import { siAnthropic, siGoogle, siOpenrouter, siDeepseek, siOllama } from 'simple-icons';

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
/** Letter fallback for a provider with no usable mark (Groq). A drawn
 *  imitation of a brand mark is a fake; a monogram is not. */
const PROVIDER_SIGIL: Record<ProviderId, string> = {
  anthropic: 'A',
  openai: 'O',
  google: 'G',
  openrouter: 'R',
  groq: 'Q',
  deepseek: 'D',
  ollama: 'L'
};

/** Official marks drawn in the current ink: simple-icons' 24×24 paths, and
 *  OpenAI's 2025 symbol from Wikimedia Commons (public domain). Groq's only
 *  public asset is a wordmark, illegible at 11px, so it keeps its letter. */
const PROVIDER_ICON: Partial<Record<ProviderId, { viewBox: string; path: string }>> = {
  anthropic: { viewBox: '0 0 24 24', path: siAnthropic.path },
  google: { viewBox: '0 0 24 24', path: siGoogle.path },
  openrouter: { viewBox: '0 0 24 24', path: siOpenrouter.path },
  deepseek: { viewBox: '0 0 24 24', path: siDeepseek.path },
  ollama: { viewBox: '0 0 24 24', path: siOllama.path },
  openai: {
    viewBox: '1.68 1.75 16.65 16.5',
    path: 'M11.248 18.25q-.825 0-1.568-.314a4.3 4.3 0 0 1-1.32-.874 4 4 0 0 1-1.304.214 4 4 0 0 1-2.046-.544 4.27 4.27 0 0 1-1.518-1.485 4 4 0 0 1-.56-2.095q0-.48.131-1.04A4.4 4.4 0 0 1 2.04 10.71a4.07 4.07 0 0 1 .017-3.4 4.2 4.2 0 0 1 1.056-1.418 3.8 3.8 0 0 1 1.6-.842 3.9 3.9 0 0 1 .76-1.683q.593-.759 1.451-1.188a4.04 4.04 0 0 1 1.832-.429q.825 0 1.567.313.742.314 1.32.875a4 4 0 0 1 1.304-.215q1.106 0 2.046.545a4.14 4.14 0 0 1 1.501 1.485q.578.941.578 2.095 0 .48-.132 1.04.66.61 1.023 1.419.363.792.363 1.666 0 .892-.38 1.717a4.3 4.3 0 0 1-1.072 1.435 3.8 3.8 0 0 1-1.584.825 3.8 3.8 0 0 1-.775 1.683 4.06 4.06 0 0 1-1.436 1.188 4.04 4.04 0 0 1-1.832.429m-4.076-2.062q.825 0 1.435-.347l3.103-1.782a.36.36 0 0 0 .164-.313v-1.42L7.881 14.62a.67.67 0 0 1-.726 0l-3.118-1.798a.5.5 0 0 1-.017.115v.198q0 .841.396 1.551.413.693 1.139 1.089a3.2 3.2 0 0 0 1.617.412m.165-2.69a.4.4 0 0 0 .181.05q.083 0 .165-.05l1.238-.71-3.977-2.31a.7.7 0 0 1-.363-.643v-3.58q-.825.362-1.32 1.122a2.9 2.9 0 0 0-.495 1.65q0 .809.413 1.55.412.743 1.072 1.123zm3.91 3.663q.875 0 1.585-.396a2.96 2.96 0 0 0 1.534-2.64v-3.564a.32.32 0 0 0-.165-.297l-1.254-.726v4.604a.7.7 0 0 1-.363.643l-3.119 1.799a3 3 0 0 0 1.783.577m.627-6.039V8.878L10.01 7.822 8.129 8.878v2.244l1.881 1.056zM7.057 5.859a.7.7 0 0 1 .363-.644l3.119-1.798a3 3 0 0 0-1.782-.578q-.874 0-1.584.396A2.96 2.96 0 0 0 6.05 4.324a3.07 3.07 0 0 0-.396 1.551v3.547q0 .199.165.314l1.237.726zm8.383 7.887q.825-.364 1.303-1.123.495-.758.495-1.65a3.15 3.15 0 0 0-.412-1.55q-.413-.743-1.073-1.123l-3.086-1.782q-.099-.065-.181-.049a.3.3 0 0 0-.165.05l-1.238.692 3.993 2.327a.6.6 0 0 1 .264.264.64.64 0 0 1 .1.363zm-3.317-8.382a.63.63 0 0 1 .726 0l3.135 1.831v-.297q0-.792-.396-1.501a2.86 2.86 0 0 0-1.105-1.155q-.71-.43-1.65-.43-.825 0-1.436.347L8.294 5.941a.36.36 0 0 0-.165.314v1.418z',
  },
};

function ProviderMark({ id }: { id: ProviderId }) {
  const mark = PROVIDER_ICON[id];
  return (
    <span aria-hidden className="vlm-ctx-pill__sigil">
      {mark ? (
        <svg width="11" height="11" viewBox={mark.viewBox} fill="currentColor">
          <path d={mark.path} />
        </svg>
      ) : (
        PROVIDER_SIGIL[id]
      )}
    </span>
  );
}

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
  // An org policy can allow only some providers or models. Main refuses a
  // forbidden pair either way (org/model-gate.ts); this is what stops the
  // refusal arriving as a toast after a click on a row that looked fine.
  const allows = useOrgAllows();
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

  // The error row of a turn the account could not pay for asks for this: the
  // way back is another model, and it is chosen here.
  useEffect(() => {
    const openPicker = (): void => setOpen(true);
    window.addEventListener('vlm:open-model-picker', openPicker);
    return () => window.removeEventListener('vlm:open-model-picker', openPicker);
  }, []);

  // On open, snap the view back to the active provider and focus search.
  useEffect(() => {
    if (!open) return;
    setViewProvider(provider);
    requestAnimationFrame(() => searchRef.current?.focus());
  }, [open, provider]);

  /**
   * Warm the ACTIVE provider's catalogue on mount, not on open.
   *
   * `Models.List` is not cached in main: every call runs
   * `provider.fetchAvailableModels`, a live HTTP request to the provider, plus
   * the model-catalogue enrichment fetch. The renderer caches the result, so
   * this happens once a session — but that once used to be the moment the user
   * clicked, and they sat in front of an empty popover waiting for a network
   * round trip.
   *
   * Measured on the component bench: opening the picker over a 320-model
   * catalogue costs 31ms with zero long tasks, so the render was never the
   * problem and capping the list further would not have helped. The wait was
   * the fetch, so the fetch moves off the click.
   *
   * Idle-scheduled so it cannot compete with the first paint of the composer.
   */
  useEffect(() => {
    if (modelsByProvider[provider]) return;
    const idle = window.requestIdleCallback?.bind(window) ?? ((fn: () => void) => setTimeout(fn, 400));
    const cancel = window.cancelIdleCallback?.bind(window);
    const handle = idle(() => host.send({ type: 'list-models', provider }));
    return () => { if (cancel && typeof handle === 'number') cancel(handle); };
  }, [provider, modelsByProvider]);

  // A provider the user BROWSES to still fetches on demand — there is no way
  // to know in advance which one that will be.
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
  const MAX_RENDERED = 24;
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


  const activeModel = modelsByProvider[provider]?.find((m) => m.id === model);
  const triggerLabel = activeModel?.displayName ?? model;

  const commit = (p: ProviderId, id: string): void => {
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
    // The rows are disabled, so a mouse cannot get here — the keyboard can,
    // and `ChangeModel` throws on a forbidden pair, which would reach the
    // reader as a bare error toast with no name on it. One chokepoint, the
    // policy's own words.
    const blocked =
      lockReason(allows, 'provider', viewProvider) ?? lockReason(allows, 'model', m.id);
    if (blocked) {
      toast.info(blocked);
      return;
    }
    commit(viewProvider, m.id);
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
        <ProviderMark id={provider} />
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
        width={248}
        maxHeight={320}
      >
        {/* Provider selector — one row that expands into the full provider
            list in place. No horizontal scroll. */}
        <button
          type="button"
          onClick={() => setProviderMenuOpen((o) => !o)}
          className="flex shrink-0 items-center gap-2 px-3 py-1.5 transition-colors hover:bg-[var(--vlm-soft-bg-hover)]"
          style={{ borderBottom: '1px solid var(--vlm-soft-border)' }}
        >
          <ProviderMark id={viewProvider} />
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
          <div className="vlm-popover-list min-h-0 flex-1 overflow-y-auto py-1">
            {railProviders.map((p) => {
              const isView = p === viewProvider;
              const isConfigured = configuredProviders.includes(p);
              const locked = lockReason(allows, 'provider', p);
              return (
                <button
                  key={p}
                  type="button"
                  onClick={() => { setViewProvider(p); setProviderMenuOpen(false); }}
                  disabled={!!locked}
                  {...(locked ? { title: locked } : {})}
                  className={cn(
                    'vlm-popover-item vlm-popover-item--compact',
                    isView && 'is-active',
                    locked && 'is-locked'
                  )}
                >
                  {isView && <span aria-hidden className="vlm-popover-item-accent" />}
                  <ProviderMark id={p} />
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
          className="flex shrink-0 items-center gap-2 px-3 py-1.5"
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

        {/* Scrollable list */}
        <div className="vlm-popover-list min-h-0 flex-1 overflow-y-auto py-1">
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
            const locked = lockReason(allows, 'model', m.id);
            return (
              <button
                key={m.id}
                ref={isCursor ? activeRef : undefined}
                type="button"
                onClick={() => pick(m)}
                onMouseEnter={() => setActiveIdx(idx)}
                disabled={!!locked}
                title={locked ?? m.id}
                className={cn(
                  'vlm-popover-item vlm-popover-item--compact',
                  isActive && 'is-active',
                  locked && 'is-locked',
                  isCursor && !locked && 'bg-[var(--vlm-soft-bg-hover)]'
                )}
              >
                {isActive && <span aria-hidden className="vlm-popover-item-accent" />}
                <span className="vlm-popover-item-label min-w-0 flex-1 truncate">{m.displayName}</span>
                {m.freeTier ? (
                  <span className="shrink-0 font-mono text-[9px] uppercase tracking-[0.14em] text-text-muted">
                    {tt('picker.free')}
                  </span>
                ) : Number.isFinite(m.inputCostPerMTok) ? (
                  <span className="shrink-0 font-mono text-[9.5px] text-text-muted tabular-nums">
                    ${m.inputCostPerMTok.toFixed(2)}
                  </span>
                ) : null}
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

