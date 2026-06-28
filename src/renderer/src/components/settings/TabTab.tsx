import { useEffect, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { cn } from '@/lib/cn';
import { SettingsRow } from './SettingsRow';
import type { TabConfig, TabProvider, TabAggressiveness } from '@shared/types';

// ── Default config (used before the main process responds) ──────────────────

const DEFAULT_CONFIG: TabConfig = {
  enabled: true,
  provider: 'auto',
  aggressiveness: 'balanced',
  enabledLanguages: ['typescript', 'javascript', 'python']
};

// ── Language catalogue ───────────────────────────────────────────────────────

interface LangEntry {
  id: string;
  label: string;
}

const LANGUAGES: LangEntry[] = [
  { id: 'typescript',  label: 'TypeScript' },
  { id: 'javascript',  label: 'JavaScript' },
  { id: 'python',      label: 'Python'     },
  { id: 'go',          label: 'Go'         },
  { id: 'rust',        label: 'Rust'       },
  { id: 'java',        label: 'Java'       },
  { id: 'csharp',      label: 'C#'         },
  { id: 'cpp',         label: 'C++'        },
  { id: 'ruby',        label: 'Ruby'       },
  { id: 'shell',       label: 'Shell'      },
];

// ── Provider options ─────────────────────────────────────────────────────────

interface ProviderOption {
  id: TabProvider;
  label: string;
  tagline: string;
}

const PROVIDERS: ProviderOption[] = [
  { id: 'auto',      label: 'Auto',              tagline: 'Use the active chat provider' },
  { id: 'anthropic', label: 'Anthropic Haiku',   tagline: 'Fast, low-latency completions' },
  { id: 'openai',    label: 'OpenAI GPT-4o-mini',tagline: 'Balanced speed and quality'    },
  { id: 'google',    label: 'Gemini Flash',      tagline: 'High throughput, low cost'     },
];

// ── Aggressiveness slider ────────────────────────────────────────────────────

interface AggressivenessStop {
  value: TabAggressiveness;
  label: string;
  description: string;
}

const AGGRESSIVENESS_STOPS: AggressivenessStop[] = [
  { value: 'off',          label: 'Off',         description: 'Completions disabled' },
  { value: 'conservative', label: 'Conservative',description: 'Trigger only when paused' },
  { value: 'balanced',     label: 'Balanced',    description: 'After every word boundary' },
  { value: 'aggressive',   label: 'Aggressive',  description: 'On every keystroke' },
];

// ── Sub-components ───────────────────────────────────────────────────────────

function SectionHeading({ children }: { children: React.ReactNode }) {
  return (
    <div className="mb-3 flex items-baseline gap-3">
      <h2 className="vlm-mono-caps !text-text-tertiary">{children}</h2>
      <div className="h-px flex-1 bg-border-faint" />
    </div>
  );
}

// ── Main export ──────────────────────────────────────────────────────────────

export function TabTab() {
  const [config, setConfig] = useState<TabConfig>(DEFAULT_CONFIG);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedFlash, setSavedFlash] = useState(false);

  useEffect(() => {
    window.api.tab.getConfig()
      .then((c: TabConfig) => { setConfig(c); setLoaded(true); })
      .catch(() => setLoaded(true));
  }, []);

  function patch<K extends keyof TabConfig>(key: K, value: TabConfig[K]): void {
    setConfig((prev) => ({ ...prev, [key]: value }));
  }

  function toggleLanguage(id: string): void {
    setConfig((prev) => {
      const has = prev.enabledLanguages.includes(id);
      return {
        ...prev,
        enabledLanguages: has
          ? prev.enabledLanguages.filter((l) => l !== id)
          : [...prev.enabledLanguages, id]
      };
    });
  }

  async function handleSave(): Promise<void> {
    if (saving) return;
    setSaving(true);
    try {
      await window.api.tab.setConfig(config);
      setSavedFlash(true);
      setTimeout(() => setSavedFlash(false), 1400);
    } finally {
      setSaving(false);
    }
  }

  const aggIndex = AGGRESSIVENESS_STOPS.findIndex((s) => s.value === config.aggressiveness);
  const resolvedAggIndex = aggIndex === -1 ? 2 : aggIndex;
  const currentAgg = AGGRESSIVENESS_STOPS[resolvedAggIndex]!;

  if (!loaded) {
    return (
      <div className="flex h-full items-center justify-center">
        <span className="vlm-mono-caps text-text-muted">Loading…</span>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-[640px] px-5 py-5">

        {/* Header */}
        <div className="mb-6 flex items-start gap-3">
          <div className="mt-1 grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-bg-elevated">
            <Sparkles className="h-4 w-4 text-text-secondary" />
          </div>
          <div>
            <h2 className="text-[22px] font-medium tracking-[-0.02em] text-text-primary">
              Tab Autocomplete
            </h2>
            <p className="mt-1 text-[13px] leading-relaxed text-text-secondary">
              Fill-in-the-middle completions as you type. Accepts with Tab;
              dismisses with Esc; word-by-word with Ctrl+Right.
            </p>
          </div>
        </div>

        {/* Master toggle */}
        <div className="vlm-settings-card">
          <SettingsRow
            variant="toggle"
            label="Enable Tab Autocomplete"
            description="Show inline ghost-text suggestions while editing."
            checked={config.enabled}
            onChange={(v) => patch('enabled', v)}
          />
        </div>

        {/* Provider */}
        <div className={cn('mt-6 transition-opacity duration-150', !config.enabled && 'pointer-events-none opacity-40')}>
          <SectionHeading>Provider</SectionHeading>
          <div className="flex flex-col gap-1.5">
            {PROVIDERS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => patch('provider', p.id)}
                className={cn(
                  'vlm-tab-provider-row group relative flex items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors duration-100',
                  config.provider === p.id
                    ? 'border-border-strong bg-bg-elevated'
                    : 'border-border-faint bg-bg-surface hover:border-border-default hover:bg-bg-elevated'
                )}
              >
                {/* Active dot */}
                <span
                  className={cn(
                    'h-2 w-2 shrink-0 rounded-full transition-colors duration-100',
                    config.provider === p.id ? 'bg-text-primary' : 'bg-bg-overlay'
                  )}
                />
                <div className="min-w-0 flex-1">
                  <div className="text-[12.5px] font-medium text-text-primary">{p.label}</div>
                  <div className="text-[11px] text-text-tertiary">{p.tagline}</div>
                </div>
                {config.provider === p.id && (
                  <span className="shrink-0 font-mono text-[10px] uppercase tracking-[0.14em] text-text-secondary">
                    active
                  </span>
                )}
              </button>
            ))}
          </div>
        </div>

        {/* Aggressiveness */}
        <div className={cn('mt-6 transition-opacity duration-150', !config.enabled && 'pointer-events-none opacity-40')}>
          <SectionHeading>Aggressiveness</SectionHeading>
          <div className="vlm-surface-card px-4 py-4">
            {/* Labels row */}
            <div className="mb-2 flex justify-between">
              {AGGRESSIVENESS_STOPS.map((stop) => (
                <span
                  key={stop.value}
                  className={cn(
                    'text-[10px] font-medium uppercase tracking-[0.1em] transition-colors duration-100',
                    config.aggressiveness === stop.value ? 'text-text-primary' : 'text-text-muted'
                  )}
                >
                  {stop.label}
                </span>
              ))}
            </div>

            {/* Slider track */}
            <div className="relative h-1.5 rounded-full bg-bg-overlay">
              {/* Fill */}
              <div
                className="absolute left-0 top-0 h-full rounded-full bg-text-primary transition-all duration-150"
                style={{ width: `${(resolvedAggIndex / (AGGRESSIVENESS_STOPS.length - 1)) * 100}%` }}
              />
              {/* Step notches */}
              {AGGRESSIVENESS_STOPS.map((stop, i) => (
                <button
                  key={stop.value}
                  type="button"
                  aria-label={stop.label}
                  onClick={() => patch('aggressiveness', stop.value)}
                  className="vlm-tab-agg-notch"
                  style={{
                    left: `calc(${(i / (AGGRESSIVENESS_STOPS.length - 1)) * 100}% - 7px)`,
                    top: '-5px'
                  }}
                >
                  <span
                    className={cn(
                      'block h-[14px] w-[14px] rounded-full border-2 transition-colors duration-100',
                      config.aggressiveness === stop.value
                        ? 'border-text-primary bg-text-primary'
                        : 'border-border-strong bg-bg-base hover:border-text-secondary'
                    )}
                  />
                </button>
              ))}
            </div>

            {/* Current description */}
            <p className="mt-3 text-[11.5px] text-text-tertiary">{currentAgg.description}</p>
          </div>
        </div>

        {/* Language toggles */}
        <div className={cn('mt-6 transition-opacity duration-150', !config.enabled && 'pointer-events-none opacity-40')}>
          <SectionHeading>Languages</SectionHeading>
          <div className="flex flex-wrap gap-1.5">
            {LANGUAGES.map((lang) => {
              const active = config.enabledLanguages.includes(lang.id);
              return (
                <button
                  key={lang.id}
                  type="button"
                  onClick={() => toggleLanguage(lang.id)}
                  className={cn(
                    'vlm-tab-lang-chip rounded-md border px-2.5 py-1 font-mono text-[11px] transition-colors duration-100',
                    active
                      ? 'border-border-strong bg-bg-elevated text-text-primary'
                      : 'border-border-faint bg-transparent text-text-muted hover:border-border-default hover:text-text-secondary'
                  )}
                >
                  {lang.label}
                </button>
              );
            })}
          </div>
          <p className="mt-2 text-[11px] text-text-muted">
            Completions are active for enabled languages only.
          </p>
        </div>

        {/* Save */}
        <div className="mt-8 flex items-center justify-end">
          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={saving}
            className={cn(
              'vlm-cta h-8 px-4 text-[12px]',
              savedFlash && 'opacity-80'
            )}
          >
            {savedFlash ? '✓ Saved' : saving ? 'Saving…' : 'Save changes'}
          </button>
        </div>

      </div>
    </div>
  );
}
