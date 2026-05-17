import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Search, Wrench } from 'lucide-react';
import { cn } from '@/lib/cn';
import { host, type ModelMetadataMsg } from '@/lib/host';
import { useChat } from '@/stores/chat';
import type { ProviderId } from '@/lib/types';
import { Popover } from './Popover';
import { modelSupportsTools, whyToolsUnavailable } from '@/lib/model-capabilities';
import { toast } from '@/lib/toast';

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
export function ModelPicker({ className, compact = false }: Props) {
  const provider = useChat((s) => s.provider);
  const model = useChat((s) => s.model);
  const setModel = useChat((s) => s.setModel);
  const cachedModels = useChat((s) => s.modelsByProvider[provider]);
  const workspaceRoot = useChat((s) => s.workspaceRoot);

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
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
      .then((providers) => {
        if (!cancelled) setHasWorkspaceKey(providers.includes(provider));
      })
      .catch(() => { /* listing failed — assume no ws key */ });
    return () => { cancelled = true; };
  }, [workspaceRoot, provider]);

  // Lazy-fetch the provider's catalogue on first open. Once cached we
  // reuse it until the user invalidates by switching providers or
  // refreshing keys.
  useEffect(() => {
    if (!open) return;
    if (!cachedModels) {
      setLoading(true);
      host.send({ type: 'list-models', provider });
    } else if (loading) {
      setLoading(false);
    }
    requestAnimationFrame(() => searchRef.current?.focus());
  }, [open, provider, cachedModels, loading]);

  useEffect(() => {
    if (cachedModels && loading) setLoading(false);
  }, [cachedModels, loading]);

  // Reset the query whenever the popover closes so re-opening starts
  // with the full list visible.
  useEffect(() => {
    if (!open) setQuery('');
  }, [open]);

  const filtered = useMemo(() => {
    if (!cachedModels) return [];
    const needle = query.trim().toLowerCase();
    if (!needle) return cachedModels;
    return cachedModels.filter(
      (m) =>
        m.id.toLowerCase().includes(needle) ||
        m.displayName.toLowerCase().includes(needle)
    );
  }, [cachedModels, query]);

  // Cap rendered items. OpenRouter ships 300+ models — DOM-rendering all of
  // them spikes paint time and (worse) makes Popover's ResizeObserver thrash
  // because the list height keeps recomputing. Show 60 visible; user can
  // search / type "Show more" to reveal the rest.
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

  const activeModel = cachedModels?.find((m) => m.id === model);
  const triggerLabel = activeModel?.displayName ?? model;

  const pick = (m: ModelMetadataMsg): void => {
    setModel(provider, m.id);
    host.send({ type: 'change-model', provider, model: m.id });
    setOpen(false);
    // Warn the user if the newly-picked model can't fire tools — they're
    // about to lose subagents, file edits, shell commands, etc. Only
    // toast on a CHANGE (m.id !== current model) so the warning doesn't
    // re-fire if the user just clicks the active row.
    if (m.id !== model && !modelSupportsTools(provider, m.id)) {
      toast.info(whyToolsUnavailable(provider, m.id));
    }
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((o) => !o)}
        title={`${PROVIDER_LABEL[provider]} · ${triggerLabel}`}
        className={cn(
          'vlm-soft-pill inline-flex h-7 shrink min-w-0 items-center gap-1.5 text-[12px] font-medium text-text-primary',
          compact ? 'w-12 justify-center px-1.5' : 'max-w-[200px] px-2.5',
          className
        )}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <span
          aria-hidden
          className="grid h-4 w-4 shrink-0 place-items-center rounded-sm bg-text-primary/10 font-mono text-[9.5px] font-bold uppercase text-text-primary"
        >
          {PROVIDER_SIGIL[provider]}
        </span>
        {hasWorkspaceKey && (
          <span
            aria-label="workspace-scoped key"
            title="Using workspace-scoped API key"
            className="font-mono text-[9px] font-bold uppercase tracking-[0.08em] text-text-tertiary"
          >
            ws
          </span>
        )}
        {!modelSupportsTools(provider, model) && (
          <span
            aria-label="model does not support tool calling"
            title="This model can't call tools (subagents, file edits, shell). Switch to Claude / GPT / Gemini for full functionality."
            className="font-mono text-[9px] font-bold uppercase tracking-[0.08em] text-[var(--warning)]"
          >
            no-tools
          </span>
        )}
        {!compact && (
          <span className="truncate text-text-secondary">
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
            placeholder={`Search ${PROVIDER_LABEL[provider]}…`}
            className="flex-1 bg-transparent text-[12px] text-text-primary outline-none placeholder:text-text-muted"
          />
          <span className="font-mono text-[9.5px] uppercase tracking-[0.16em] text-text-muted">
            {filtered.length}
          </span>
        </div>

        {/* Scrollable list */}
        <div className="flex-1 overflow-y-auto py-1">
          {loading && !cachedModels && (
            <div className="px-3 py-6 text-center text-[11.5px] text-text-muted">
              Loading models…
            </div>
          )}
          {!loading && cachedModels && filtered.length === 0 && (
            <div className="px-3 py-6 text-center text-[11.5px] text-text-muted">
              No matches.
            </div>
          )}
          {visible.map((m) => {
            const isActive = m.id === model;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => pick(m)}
                className={cn('vlm-popover-item items-center', isActive && 'is-active')}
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
                      Free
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
                        aria-label="Supports tool use"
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
              Show {hiddenCount} more
            </button>
          )}
        </div>
      </Popover>
    </>
  );
}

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
