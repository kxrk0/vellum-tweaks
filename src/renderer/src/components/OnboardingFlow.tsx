import { useEffect, useState } from 'react';
import { ArrowRight, ArrowUpRight, Check } from 'lucide-react';
import { cn } from '@/lib/cn';
import { host } from '@/lib/host';
import { useChat } from '@/stores/chat';
import { BrandMark } from './BrandMark';
import { PROVIDERS, type ProviderEntry } from '@/lib/providers';

/**
 * Onboarding overlay — shown when no API key is configured for any
 * provider. Two short steps: pick a provider, paste the key. Free-tier
 * providers are flagged so the user immediately sees they can try
 * Vellum without spending money.
 */

export function OnboardingFlow() {
  const [step, setStep] = useState<1 | 2>(1);
  const [picked, setPicked] = useState<ProviderEntry | null>(null);
  const [key, setKey] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Local-store mutator — flip the active provider+model immediately
  // so the rest of the UI (ModelPicker, agent context) reflects the
  // user's choice even before the host's state-patch round-trips.
  const setModel = useChat((s) => s.setModel);

  const submit = async (): Promise<void> => {
    if (!picked || !key.trim()) return;
    setError(null);
    setSubmitting(true);
    const trimmed = key.trim();
    // Probe the key before committing — a bad key would otherwise pass
    // onboarding and only surface as a 401 on the first real message.
    let valid = true;
    try {
      const r = await window.api?.models?.validateKey(picked.id, trimmed);
      if (r && r.valid === false) valid = false;
    } catch {
      // Probe itself failed (offline) — don't trap a possibly-good key here.
    }
    if (!valid) {
      setSubmitting(false);
      setError('That API key was rejected. Double-check it and try again.');
      return;
    }
    const defaultModel = picked.defaultModel;
    try {
      // 1. Local first — store update is synchronous and ModelPicker
      //    sees the new provider context immediately on next open.
      setModel(picked.id, defaultModel);
      // 2. Host syncs — secret persist + agent rebuild + state-patch echo.
      host.send({ type: 'set-api-key', provider: picked.id, key: trimmed });
      host.send({
        type: 'change-model',
        provider: picked.id,
        model: defaultModel
      });
    } catch {
      setSubmitting(false);
      setError('Could not save the key. Please try again.');
    }
  };

  // Watch for our key to land in configuredProviders — then close.
  const configured = useChat((s) => s.configuredProviders);
  const dismissed = picked && configured.includes(picked.id);

  // Dismissal arrives asynchronously (secret persist + agent rebuild + the
  // configuredProviders echo). If it never lands — invalid key, secret-store
  // failure — the button would otherwise sit on "Saving…" forever. Time out
  // and surface a retry so the user is never trapped on the setup screen.
  useEffect(() => {
    if (!submitting) return;
    const t = setTimeout(() => {
      setSubmitting(false);
      setError('That key could not be verified. Double-check it and try again.');
    }, 12_000);
    return () => clearTimeout(t);
  }, [submitting]);

  if (dismissed) return null;

  return (
    <div className="absolute inset-0 z-40 flex items-center justify-center bg-bg-base/95 backdrop-blur-md p-4">
      <div className="vlm-surface-card relative w-full max-w-[520px] p-6 animate-rise">
        <div className="mb-5 flex items-center gap-3">
          <BrandMark size={40} />
          <div>
            <div className="vlm-h2">Welcome to Vellum Code</div>
            <div className="text-[12px] text-text-tertiary">
              {step === 1 ? 'Choose a provider to start.' : `Add your ${picked?.label} key.`}
            </div>
          </div>
        </div>

        {step === 1 && (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {PROVIDERS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  setPicked(p);
                  setStep(2);
                }}
                className={cn(
                  'group relative flex flex-col items-start gap-1 rounded-md border border-border bg-bg-elevated px-3 py-2.5 text-left transition-colors',
                  'hover:border-border-strong'
                )}
              >
                <div className="flex w-full items-center justify-between">
                  <span className="text-[13px] font-medium text-text-primary">{p.label}</span>
                  {p.free && (
                    <span
                      className="rounded px-1.5 py-0.5 text-[9.5px] font-bold uppercase tracking-[0.14em] tabular-nums"
                      style={{
                        background: 'linear-gradient(135deg, #ffffff 0%, #d4d4d4 100%)',
                        color: '#0a0a0a',
                        boxShadow: 'inset 0 0 0 1px rgba(255,255,255,0.55)'
                      }}
                    >
                      Free
                    </span>
                  )}
                </div>
                <div className="text-[11.5px] text-text-tertiary">{p.tagline}</div>
              </button>
            ))}
          </div>
        )}

        {step === 2 && picked && (
          <div className="flex flex-col gap-3">
            <button
              type="button"
              onClick={() => host.send({ type: 'open-external', url: picked.keyUrl })}
              className="inline-flex items-center gap-1.5 self-start text-[12px] text-text-secondary hover:text-text-primary transition-colors"
            >
              Get a key from {picked.label}
              <ArrowUpRight className="h-3 w-3" />
            </button>

            <input
              type="password"
              value={key}
              onChange={(e) => {
                setKey(e.target.value);
                if (error) setError(null);
              }}
              autoFocus
              placeholder={`${picked.label} API key`}
              className="h-9 rounded-md border border-border bg-bg-elevated px-3 text-[13px] text-text-primary outline-none focus:border-border-strong"
            />
            {error ? (
              <div className="text-[11px] text-[var(--danger)]">{error}</div>
            ) : (
              <div className="text-[11px] text-text-muted">
                Stored encrypted in your OS keychain. Never leaves your machine until a request is made.
              </div>
            )}

            <div className="mt-1 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  setStep(1);
                  setKey('');
                  setError(null);
                  setSubmitting(false);
                }}
                className="rounded px-2 py-1 text-[12px] text-text-tertiary hover:text-text-primary"
              >
                Back
              </button>
              <button
                type="button"
                onClick={() => void submit()}
                disabled={!key.trim() || submitting}
                className="vlm-cta"
              >
                {submitting ? 'Saving…' : 'Save key'}
                {submitting ? <Check className="h-3.5 w-3.5" /> : <ArrowRight className="h-3.5 w-3.5" />}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

