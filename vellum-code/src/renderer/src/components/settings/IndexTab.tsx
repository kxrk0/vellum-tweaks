import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { cn } from '@/lib/cn';
import type { EmbedderConfig, EmbedderProvider, IndexProgress, IndexStatus } from '@shared/types';

// ── Helpers ───────────────────────────────────────────────────────────────────

function SectionHeading({ children }: { children: React.ReactNode }) {
  return (
    <div className="mb-3 flex items-baseline gap-3">
      <h2 className="vlm-mono-caps !text-text-tertiary">{children}</h2>
      <div className="h-px flex-1 bg-border-faint" />
    </div>
  );
}

const DEFAULT_MODEL: Record<EmbedderProvider, string> = {
  openai: 'text-embedding-3-small',
  voyage: 'voyage-code-3',
  ollama: 'nomic-embed-text'
};

// ── IndexTab ──────────────────────────────────────────────────────────────────

export function IndexTab() {
  const [status, setStatus] = useState<IndexStatus | null>(null);
  const [progress, setProgress] = useState<IndexProgress | null>(null);
  const [lastReindex, setLastReindex] = useState<Date | null>(null);
  const [config, setConfig] = useState<EmbedderConfig>({ provider: 'openai' });
  const [saving, setSaving] = useState(false);
  const [saveResult, setSaveResult] = useState<'idle' | 'saved' | 'error'>('idle');

  // Load status + settings on mount.
  useEffect(() => {
    const api = window.api?.index;
    if (!api) return;

    let alive = true;

    api.getStatus().then((s: IndexStatus) => {
      if (alive) setStatus(s);
    }).catch(() => {});

    api.getSettings().then((c: EmbedderConfig) => {
      if (alive) setConfig(c);
    }).catch(() => {});

    const offProgress = api.onProgress((p: IndexProgress) => {
      if (!alive) return;
      setProgress(p);
      if (p.state === 'idle') {
        setLastReindex(new Date());
        api.getStatus().then((s: IndexStatus) => { if (alive) setStatus(s); }).catch(() => {});
      }
    });

    return () => {
      alive = false;
      offProgress();
    };
  }, []);

  const isRunning = progress !== null
    ? progress.state === 'running'
    : (status?.progress.state === 'running') === true;
  const current = progress?.current ?? status?.progress.current ?? 0;
  const total = progress?.total ?? status?.progress.total ?? 0;
  const count = status?.count ?? 0;

  const progressPct = total > 0 ? Math.round((current / total) * 100) : 0;

  function handleProviderChange(provider: EmbedderProvider) {
    setConfig((prev) => ({
      ...prev,
      provider,
      modelId: DEFAULT_MODEL[provider]
    }));
  }

  async function handleSave() {
    const api = window.api?.index;
    if (!api || saving) return;

    setSaving(true);
    try {
      await api.setSettings(config);
      setSaveResult('saved');
      setTimeout(() => setSaveResult('idle'), 2000);
    } catch {
      setSaveResult('error');
      setTimeout(() => setSaveResult('idle'), 3000);
    } finally {
      setSaving(false);
    }
  }

  async function handleReindex() {
    const api = window.api?.index;
    if (!api || isRunning) return;
    await api.reindex().catch(() => {});
  }

  return (
    <div className="vlm-index-tab h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-[640px] px-5 py-5">

        <div className="mb-6">
          <h2 className="text-[22px] font-medium tracking-[-0.02em] text-text-primary">Codebase Index</h2>
          <p className="mt-1 text-[13px] leading-relaxed text-text-secondary">
            Semantic vector index of your workspace. Powers context-aware retrieval during agent sessions.
          </p>
        </div>

        {/* ── Status ── */}
        <SectionHeading>Status</SectionHeading>
        <div className="vlm-surface-card px-3 py-3">
          {isRunning ? (
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="text-[13px] text-text-primary">
                  Indexing {current.toLocaleString()} / {total.toLocaleString()} files…
                </span>
                <button
                  type="button"
                  onClick={() => window.api?.index?.cancel?.()}
                  className="text-[11.5px] text-text-tertiary hover:text-text-primary"
                >
                  Cancel
                </button>
              </div>
              <div className="vlm-index-progress-bar">
                <div
                  className="vlm-index-progress-fill"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>
          ) : (
            <div className="flex items-center justify-between">
              <div>
                <p className="text-[13px] text-text-primary">
                  {count > 0
                    ? `${count.toLocaleString()} chunks indexed`
                    : 'Not indexed yet'}
                </p>
                {lastReindex && (
                  <p className="mt-0.5 text-[11.5px] text-text-tertiary">
                    Last updated {lastReindex.toLocaleString()}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={handleReindex}
                className="inline-flex items-center gap-1.5 rounded-md border border-border-default px-2.5 py-1.5 text-[12px] text-text-secondary hover:border-border-strong hover:text-text-primary transition-colors"
              >
                <RefreshCw className="h-3 w-3" />
                Re-index
              </button>
            </div>
          )}
        </div>

        {/* ── Embedding Provider ── */}
        <div className="mt-6">
          <SectionHeading>Embedding Provider</SectionHeading>
          <div className="vlm-surface-card divide-y divide-border-faint">
            {(['openai', 'voyage', 'ollama'] as EmbedderProvider[]).map((p) => (
              <label
                key={p}
                className="flex cursor-pointer items-start gap-3 px-3 py-3"
              >
                <input
                  type="radio"
                  name="embedder-provider"
                  value={p}
                  checked={config.provider === p}
                  onChange={() => handleProviderChange(p)}
                  className="mt-0.5 accent-text-primary"
                />
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-medium capitalize text-text-primary">{p}</div>
                  <div className="text-[11.5px] text-text-tertiary">
                    {p === 'openai' && 'text-embedding-3-small / text-embedding-3-large'}
                    {p === 'voyage' && 'voyage-code-3 — top-ranked code embeddings'}
                    {p === 'ollama' && 'nomic-embed-text or any Ollama embed model (local, free)'}
                  </div>
                </div>
              </label>
            ))}
          </div>
        </div>

        {/* ── Model ── */}
        <div className="mt-6">
          <SectionHeading>Model</SectionHeading>
          <div className="vlm-surface-card px-3 py-3">
            <input
              type="text"
              value={config.modelId ?? DEFAULT_MODEL[config.provider]}
              onChange={(e) => setConfig((prev) => ({ ...prev, modelId: e.target.value }))}
              className="h-8 w-full rounded-md border border-border bg-bg-elevated px-3 text-[12.5px] text-text-primary outline-none placeholder:text-text-muted focus:border-border-strong"
              placeholder={DEFAULT_MODEL[config.provider]}
            />
          </div>
        </div>

        {/* ── API Key ── */}
        {config.provider !== 'ollama' && (
          <div className="mt-6">
            <SectionHeading>API Key</SectionHeading>
            <div className="vlm-surface-card px-3 py-3">
              <p className="mb-2 text-[11.5px] text-text-tertiary">
                {config.provider === 'openai'
                  ? 'Uses your OpenAI key from the Providers tab.'
                  : 'Uses your Voyage AI key from the Providers tab.'}
              </p>
              <input
                type="password"
                value={config.apiKey ?? ''}
                onChange={(e) => setConfig((prev) => ({ ...prev, apiKey: e.target.value }))}
                placeholder="Override (leave blank to use Providers key)"
                className="h-8 w-full rounded-md border border-border bg-bg-elevated px-3 text-[12.5px] text-text-primary outline-none placeholder:text-text-muted focus:border-border-strong"
              />
            </div>
          </div>
        )}

        {/* ── Ollama URL ── */}
        {config.provider === 'ollama' && (
          <div className="mt-6">
            <SectionHeading>Ollama URL</SectionHeading>
            <div className="vlm-surface-card px-3 py-3">
              <input
                type="text"
                value={config.ollamaUrl ?? ''}
                onChange={(e) => setConfig((prev) => ({ ...prev, ollamaUrl: e.target.value || undefined }))}
                placeholder="http://localhost:11434"
                className="h-8 w-full rounded-md border border-border bg-bg-elevated px-3 text-[12.5px] text-text-primary outline-none placeholder:text-text-muted focus:border-border-strong"
              />
            </div>
          </div>
        )}

        {/* ── Save button ── */}
        <div className="mt-6 flex justify-end">
          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className={cn(
              'vlm-cta h-8 px-4 text-[12px]',
              saveResult === 'error' && 'opacity-70'
            )}
          >
            {saving
              ? 'Saving…'
              : saveResult === 'saved'
              ? 'Saved'
              : saveResult === 'error'
              ? 'Error — retry'
              : 'Save & Reindex'}
          </button>
        </div>

      </div>
    </div>
  );
}
