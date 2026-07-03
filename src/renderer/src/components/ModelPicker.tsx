import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Plus, Search, Wrench } from 'lucide-react';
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

interface Props {
  className?: string;
  /** When true, the trigger collapses to a sigil + short id. Used by
   *  the chat input when the host panel is too narrow to fit the full
   *  layout without truncating into illegibility. */
  compact?: boolean;
}

/**
 * Model picker — searchable list of the active provider's catalogue.
 *
 * On first open we ask the host for a fresh model list (lazy fetch to
 * keep startup snappy). Subsequent opens reuse the cached list from
 * the chat store. The popover layer is the shared `Popover` primitive
 * — all viewport math, lazy-content reflow, and outside-click closing
 * lives there. This component only owns content + state.
 *
 * Trigger format:
 *   - normal: `[provider letter] [short model id] ▾`
 *   - compact: `[provider letter] ▾`           (sub-200px panels)
 *
 * The provider sigil is intentionally there in normal mode too — when
 * the user has many providers configured, naming the model alone can
 * be ambiguous (`gpt-4o` exists on OpenAI AND OpenRouter).
 */
interface Entry {
  provider: ProviderId;
  m: ModelMetadataMsg;
}

function ModelPickerInner({ className, compact = false }: Props) {
  const tt = useT();
  const provider = useChat((s) => s.provider);
  const model = useChat((s) => s.model);
  const setModel = useChat((s) => s.setModel);
  const modelsByProvider = useChat((s) => s.modelsByProvider);
  const configuredProviders = useChat((s) => s.configuredProviders);
  const workspaceRoot = useChat((s) => s.workspaceRoot);

  // Every provider the user has a key for — that's the real reach of the
  // picker. Fall back to the active provider so the list is never empty on a
  // fresh session where the configured list hasn't synced yet.
  const providers = useMemo<ProviderId[]>(
    () => (configuredProviders.length ? configuredProviders : [provider]),
    [configuredProviders, provider]
  );

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [hasWorkspaceKey, setHasWorkspaceKey] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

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

  // Lazy-fetch every configured provider's catalogue on first open — so the
  // list spans all providers, not just the active one. Cached lists are
  // reused until the user refreshes keys or switches.
  useEffect(() => {
    if (!open) return;
    for (const p of providers) {
      if (!modelsByProvider[p]) host.send({ type: 'list-models', provider: p });
    }
    requestAnimationFrame(() => searchRef.current?.focus());
  }, [open, providers, modelsByProvider]);

  const loading = open && providers.every((p) => !modelsByProvider[p]);
  const multiProvider = providers.length > 1;

  // Reset the query whenever the popover closes so re-opening starts
  // with the full list visible.
  useEffect(() => {
    if (!open) setQuery('');
  }, [open]);

  const filtered = useMemo<Entry[]>(() => {
    const needle = query.trim().toLowerCase();
    const entries: Entry[] = [];
    for (const p of providers) {
      for (const m of modelsByProvider[p] ?? []) {
        if (
          !needle ||
          m.id.toLowerCase().includes(needle) ||
          m.displayName.toLowerCase().includes(needle) ||
          (PROVIDER_LABEL[p] ?? p).toLowerCase().includes(needle)
        ) {
          entries.push({ provider: p, m });
        }
      }
    }
    return entries;
  }, [providers, modelsByProvider, query]);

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

  // Reset "show all" whenever the popover closes or the query changes — fresh
  // session starts with the cap re-applied.
  useEffect(() => {
    setShowAll(false);
  }, [open, query]);

  const activeModel = modelsByProvider[provider]?.find((m) => m.id === model);
  const triggerLabel = activeModel?.displayName ?? model;

  const pick = (entry: Entry): void => {
    // setModel switches both provider and model in the store; change-model
    // carries the provider so the session re-resolves the right key.
    setModel(entry.provider, entry.m.id);
    host.send({ type: 'change-model', provider: entry.provider, model: entry.m.id });
    setOpen(false);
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
        width={300}
        maxHeight={400}
      >
        {/* Search header — minimal hairline */}
        <div
          className="flex items-center gap-2 px-3 py-2"
          style={{ borderBottom: '1px solid var(--vlm-soft-border)' }}
        >
          <Search className="h-3 w-3 shrink-0 text-text-muted" />
          <input
            ref={searchRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              multiProvider
                ? tt('picker.searchAll')
                : tt('picker.search', { provider: PROVIDER_LABEL[provider] ?? provider })
            }
            className="flex-1 bg-transparent text-[12px] text-text-primary outline-none placeholder:text-text-muted"
          />
          <span className="font-mono text-[9.5px] uppercase tracking-[0.16em] text-text-muted">
            {filtered.length}
          </span>
        </div>

        {/* Scrollable list */}
        <div className="flex-1 overflow-y-auto py-1">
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
          {visible.map((entry, idx) => {
            const m = entry.m;
            const isActive = m.id === model && entry.provider === provider;
            // Provider header before the first row of each group — only when
            // more than one provider is in play, so the single-provider case
            // stays as clean as before.
            const showHeader = multiProvider && visible[idx - 1]?.provider !== entry.provider;
            return (
              <div key={`${entry.provider}:${m.id}`}>
                {showHeader && (
                  <div className="flex items-center gap-1.5 px-3 pb-1 pt-2 font-mono text-[9px] uppercase tracking-[0.16em] text-text-muted">
                    <span className="vlm-ctx-pill__sigil">{PROVIDER_SIGIL[entry.provider]}</span>
                    {PROVIDER_LABEL[entry.provider] ?? entry.provider}
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => pick(entry)}
                  className={cn('vlm-popover-item w-full items-center', isActive && 'is-active')}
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
                    ) : (
                      <span className="font-mono text-[9.5px] text-text-muted tabular-nums">
                        ${m.inputCostPerMTok.toFixed(2)}/M
                      </span>
                    )}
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
              </div>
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

        {/* Footer — always signals that more providers exist behind Settings,
            so the picker never reads as "these are the only models". */}
        <button
          type="button"
          onClick={openProviderSettings}
          className="flex w-full items-center gap-2 px-3 py-2 text-[11.5px] text-text-tertiary transition-colors hover:text-text-secondary"
          style={{ borderTop: '1px solid var(--vlm-soft-border)' }}
        >
          <Plus className="h-3 w-3 shrink-0" />
          {tt('picker.addProvider')}
        </button>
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
