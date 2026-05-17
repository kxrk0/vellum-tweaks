import { useEffect, useState } from 'react';
import { ArrowUpRight, Check, Eye, EyeOff, KeyRound, Globe2 } from 'lucide-react';
import { cn } from '@/lib/cn';

function SubHeading({ children }: { children: React.ReactNode }) {
  return (
    <div className="mb-3 flex items-baseline gap-3">
      <h3 className="vlm-mono-caps !text-text-tertiary">{children}</h3>
      <div className="h-px flex-1 bg-border-faint" />
    </div>
  );
}

export function WebTab() {
  const [draft, setDraft] = useState('');
  const [revealed, setRevealed] = useState(false);
  const [configured, setConfigured] = useState(false);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');

  useEffect(() => {
    window.api?.secrets?.getGeneric?.('tavily').then((val: string | null) => {
      setConfigured(!!val);
    }).catch(() => {});
  }, []);

  async function handleSave() {
    const trimmed = draft.trim();
    if (!trimmed) return;
    setSaveState('saving');
    try {
      const ok = await window.api?.secrets?.setGeneric?.('tavily', trimmed);
      if (ok) {
        setSaveState('saved');
        setConfigured(true);
        setDraft('');
        setTimeout(() => setSaveState('idle'), 1400);
      } else {
        setSaveState('error');
        setTimeout(() => setSaveState('idle'), 3000);
      }
    } catch {
      setSaveState('error');
      setTimeout(() => setSaveState('idle'), 3000);
    }
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-[640px] px-5 py-5">
        <div className="mb-6">
          <h2 className="text-[22px] font-medium tracking-[-0.02em] text-text-primary">Web Tools</h2>
          <p className="mt-1 text-[13px] leading-relaxed text-text-secondary">
            Configure API keys for web-fetching and search tools available to the
            agent. Keys are stored in the OS keychain via the same secure store as
            provider keys.
          </p>
        </div>

        {/* Tavily card */}
        <article className="vlm-surface-card p-3">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <h3 className="font-display text-[13.5px] font-semibold tracking-[-0.01em] text-text-primary">
                  Tavily Search
                </h3>
                {configured && (
                  <span className="inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-[0.14em] text-success">
                    <span
                      className="h-1.5 w-1.5 rounded-full bg-success"
                      style={{ boxShadow: '0 0 6px rgba(80,227,194,0.55)' }}
                    />
                    Connected
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-[11.5px] leading-relaxed text-text-tertiary">
                Powers the <span className="font-mono text-[11px]">web_search</span> tool.
                Free tier includes 1 000 searches / month.
              </p>
            </div>
            <button
              type="button"
              onClick={() => window.open('https://app.tavily.com', '_blank')}
              className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-border-faint px-2 text-[11px] text-text-tertiary transition-colors hover:border-border hover:text-text-secondary"
            >
              Get key
              <ArrowUpRight className="h-3 w-3" />
            </button>
          </div>

          <div className="mt-3 flex items-center gap-2">
            <div className="relative flex-1">
              <KeyRound className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-text-muted" />
              <input
                type={revealed ? 'text' : 'password'}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') void handleSave(); }}
                placeholder={configured ? 'Replace existing key…' : 'Paste Tavily API key'}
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
              onClick={() => void handleSave()}
              disabled={!draft.trim() || saveState === 'saving'}
              className="vlm-cta h-8 px-3 text-[12px]"
            >
              {saveState === 'saved' ? (
                <>
                  <Check className="h-3.5 w-3.5" />
                  Saved
                </>
              ) : saveState === 'saving' ? (
                'Saving…'
              ) : saveState === 'error' ? (
                'Error'
              ) : (
                'Save'
              )}
            </button>
          </div>
        </article>

        <div className="mt-8">
          <SubHeading>Test a URL</SubHeading>
          <UrlTester />
        </div>

        <div className="mt-8">
          <SubHeading>Available Tools</SubHeading>
          <div className="vlm-surface-card divide-y divide-border-faint px-3">
            {[
              { name: 'fetch_url', desc: 'GET any URL and return the raw response body (1 MB cap).' },
              { name: 'post_url', desc: 'POST JSON or text to any URL and return the response.' },
              { name: 'web_search', desc: 'Search the web via Tavily and return ranked results.' },
              { name: 'web_fetch_markdown', desc: 'Fetch a page and extract clean Markdown via Readability (32 KB cap).' },
              { name: 'check_url_status', desc: 'HEAD request — returns HTTP status and response headers.' }
            ].map((t) => (
              <div key={t.name} className="flex items-start gap-3 py-2.5">
                <code className="mt-px shrink-0 rounded bg-bg-overlay px-1.5 py-0.5 font-mono text-[11px] text-text-secondary">
                  {t.name}
                </code>
                <p className="text-[11.5px] text-text-tertiary">{t.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/* ── URL tester — quick reachability check ──────────────────────────────
 *
 * Sends a HEAD-then-GET request via fetch() in the renderer (subject to
 * CSP). Reports HTTP status, content-type, and round-trip ms. Useful for
 * verifying the egress gate isn't blocking a host before configuring an
 * MCP server / plugin / search endpoint against it.
 */
function UrlTester() {
  const [url, setUrl] = useState('');
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<
    | null
    | { ok: boolean; status: number; statusText: string; type?: string; ms: number }
    | { ok: false; error: string; ms: number }
  >(null);

  async function handleTest(): Promise<void> {
    const u = url.trim();
    if (!u) return;
    if (!/^https?:\/\//i.test(u)) {
      setResult({ ok: false, error: 'URL must start with http:// or https://', ms: 0 });
      return;
    }
    setPending(true);
    setResult(null);
    const started = performance.now();
    try {
      // HEAD first; some hosts 405 HEAD so fall back to GET with no-body read.
      let res: Response;
      try {
        res = await fetch(u, { method: 'HEAD' });
      } catch {
        res = await fetch(u, { method: 'GET' });
      }
      const ms = Math.round(performance.now() - started);
      setResult({
        ok: res.ok,
        status: res.status,
        statusText: res.statusText,
        type: res.headers.get('content-type') ?? undefined,
        ms,
      });
    } catch (err) {
      const ms = Math.round(performance.now() - started);
      setResult({ ok: false, error: err instanceof Error ? err.message : String(err), ms });
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="vlm-surface-card p-3">
      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <Globe2 className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-text-muted" />
          <input
            type="url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') void handleTest(); }}
            placeholder="https://api.example.com/health"
            className="vlm-focus-ring h-8 w-full rounded-md border border-border bg-bg-elevated pl-8 pr-3 font-mono text-[12px] text-text-primary outline-none placeholder:text-text-muted focus:border-border-strong"
          />
        </div>
        <button
          type="button"
          onClick={() => void handleTest()}
          disabled={!url.trim() || pending}
          className="vlm-cta h-8 px-3 text-[12px]"
        >
          {pending ? 'Testing…' : 'Test'}
        </button>
      </div>
      {result && (
        <div className="mt-2.5 flex flex-wrap items-center gap-2 font-mono text-[11px]">
          {'error' in result ? (
            <>
              <span className="rounded border border-danger/30 bg-danger/10 px-1.5 py-0.5 text-danger">
                ERROR
              </span>
              <span className="text-text-tertiary">{result.error}</span>
              <span className="text-text-muted">· {result.ms}ms</span>
            </>
          ) : (
            <>
              <span
                className={cn(
                  'rounded border px-1.5 py-0.5',
                  result.ok
                    ? 'border-success/30 bg-success/10 text-success'
                    : result.status >= 300 && result.status < 400
                      ? 'border-warning/30 bg-warning/10 text-warning'
                      : 'border-danger/30 bg-danger/10 text-danger',
                )}
              >
                {result.status} {result.statusText || ''}
              </span>
              {result.type && (
                <span className="text-text-tertiary">{result.type}</span>
              )}
              <span className="text-text-muted">· {result.ms}ms</span>
            </>
          )}
        </div>
      )}
    </div>
  );
}
