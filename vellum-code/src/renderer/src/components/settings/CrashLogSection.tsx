import { useEffect, useState } from 'react';
import { Check, ChevronDown, ChevronRight, Copy, Send, Trash2 } from 'lucide-react';
import { cn } from '@/lib/cn';
import { toast } from '@/lib/toast';
import { confirm } from '@/components/ConfirmDialog';
import type { CrashReport } from '@shared/types';

function CopyBtn({ label, text }: { label: string; text: string }) {
  const [copied, setCopied] = useState(false);
  const handle = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      toast.success(`${label} copied.`);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error('Copy failed.');
    }
  };
  return (
    <button
      type="button"
      onClick={() => void handle()}
      title={`Copy ${label.toLowerCase()} to clipboard`}
      className="inline-flex items-center gap-1 rounded border border-border-faint px-1.5 py-0.5 font-mono text-[10px] text-text-tertiary transition-colors hover:border-border hover:text-text-secondary"
    >
      {copied ? <Check className="h-2.5 w-2.5 vlm-check-in" /> : <Copy className="h-2.5 w-2.5" />}
      {copied ? 'Copied' : label}
    </button>
  );
}

function relativeTime(ms: number): string {
  const delta = Date.now() - ms;
  const s = Math.floor(delta / 1000);
  if (s < 60) return 'just now';
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  return d < 30 ? `${d}d ago` : `${Math.floor(d / 30)}mo ago`;
}

const SOURCE_BADGE: Record<CrashReport['source'], string> = {
  main: 'bg-orange-950/60 text-orange-400 border-orange-900/60',
  renderer: 'bg-blue-950/60 text-blue-400 border-blue-900/60',
};

const TYPE_BADGE: Record<CrashReport['type'], string> = {
  uncaught: 'bg-rose-950/60 text-rose-400 border-rose-900/60',
  rejection: 'bg-amber-950/60 text-amber-400 border-amber-900/60',
  react: 'bg-violet-950/60 text-violet-400 border-violet-900/60',
  'gpu-process': 'bg-zinc-800 text-zinc-400 border-zinc-700',
};

export function CrashLogSection() {
  const [reports, setReports] = useState<CrashReport[]>([]);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [endpoint, setEndpoint] = useState('');
  const [sendStatus, setSendStatus] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    try {
      const all = await window.api.crash.list();
      setReports([...all].reverse());
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, []);

  const handleClear = async () => {
    const ok = await confirm({
      title: `Clear ${reports.length} crash report${reports.length === 1 ? '' : 's'}?`,
      body: 'The local reports will be wiped. Anything you haven\'t already exported is gone.',
      confirmLabel: 'Clear all',
      danger: true,
    });
    if (!ok) return;
    await window.api.crash.clear();
    setReports([]);
    setExpandedId(null);
    toast.info('Crash log cleared.');
  };

  const handleSend = async () => {
    if (!endpoint.trim()) return;
    setSendStatus('Sending...');
    const results = await Promise.all(
      reports.map((r) => window.api.crash.send({ report: r, endpoint: endpoint.trim() }))
    );
    const allOk = results.every((r) => r.ok);
    setSendStatus(allOk ? 'Sent.' : 'Stub — remote reporting not yet configured.');
    setTimeout(() => setSendStatus(null), 3000);
  };

  return (
    <div className="space-y-4">
      {/* Header row */}
      <div className="flex items-baseline justify-between">
        <div>
          <h2 className="text-[22px] font-medium tracking-[-0.02em] text-text-primary">
            Crash Log
            {reports.length > 0 && (
              <span className="ml-2 font-mono text-[13px] font-normal text-text-muted tabular-nums">
                {reports.length}
              </span>
            )}
          </h2>
          <p className="mt-1 text-[13px] leading-relaxed text-text-secondary">
            Uncaught errors and promise rejections captured at runtime. Reports are stored locally — nothing is sent without your action.
          </p>
        </div>
        {reports.length > 0 && (
          <button
            onClick={handleClear}
            className="ml-4 flex shrink-0 items-center gap-1 rounded px-2 py-1 text-[12px] text-text-tertiary hover:bg-bg-elevated hover:text-danger"
          >
            <Trash2 className="h-3 w-3" />
            Clear all
          </button>
        )}
      </div>

      {/* Report list */}
      {loading ? (
        <p className="text-[12px] text-text-muted">Loading…</p>
      ) : reports.length === 0 ? (
        <p className="text-[12px] text-text-muted">No crash reports recorded.</p>
      ) : (
        <div className="vlm-settings-card">
          {reports.map((r) => (
            <div key={r.id} className="group">
              <button
                onClick={() => setExpandedId(expandedId === r.id ? null : r.id)}
                className="flex w-full items-start gap-2 px-3 py-2.5 text-left hover:bg-bg-elevated"
              >
                <span className="mt-0.5 shrink-0 text-text-muted">
                  {expandedId === r.id ? (
                    <ChevronDown className="h-3 w-3" />
                  ) : (
                    <ChevronRight className="h-3 w-3" />
                  )}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={cn(
                        'rounded border px-1.5 py-0.5 font-mono text-[9.5px] uppercase tracking-wide',
                        SOURCE_BADGE[r.source]
                      )}
                    >
                      {r.source}
                    </span>
                    <span
                      className={cn(
                        'rounded border px-1.5 py-0.5 font-mono text-[9.5px] uppercase tracking-wide',
                        TYPE_BADGE[r.type]
                      )}
                    >
                      {r.type}
                    </span>
                    <span className="font-mono text-[10px] text-text-muted">{relativeTime(r.ts)}</span>
                  </div>
                  <p className="mt-1 truncate text-[12px] text-text-secondary">{r.message}</p>
                </div>
              </button>

              {expandedId === r.id && (
                <div className="border-t border-border-faint bg-bg-base px-3 pb-3 pt-2">
                  <div className="mb-1.5 flex items-center justify-end gap-1">
                    <CopyBtn label="Stack" text={r.stack ?? r.message} />
                    {r.context && (
                      <CopyBtn label="JSON" text={JSON.stringify(r, null, 2)} />
                    )}
                  </div>
                  <pre className="max-h-[240px] overflow-auto whitespace-pre font-mono text-[11px] leading-[1.55] text-text-tertiary">
                    {r.stack ?? r.message}
                  </pre>
                  {r.context && (
                    <pre className="mt-2 max-h-[120px] overflow-auto whitespace-pre font-mono text-[10.5px] text-text-muted">
                      {JSON.stringify(r.context, null, 2)}
                    </pre>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Remote send stub */}
      <div className="space-y-2 rounded-lg border border-border-faint p-3">
        <p className="font-mono text-[10.5px] uppercase tracking-[0.14em] text-text-tertiary">
          Send to remote endpoint
        </p>
        <p className="text-[11.5px] text-text-muted">
          Stub — wire your backend URL below. HTTP POST is not yet implemented.
        </p>
        <div className="flex gap-2">
          <input
            type="url"
            value={endpoint}
            onChange={(e) => setEndpoint(e.target.value)}
            placeholder="https://your-backend.example/crash"
            className="min-w-0 flex-1 rounded border border-border-default bg-bg-base px-2.5 py-1.5 font-mono text-[12px] text-text-secondary placeholder:text-text-muted focus:border-border-strong focus:outline-none"
          />
          <button
            onClick={handleSend}
            disabled={!endpoint.trim() || reports.length === 0}
            className="flex items-center gap-1.5 rounded border border-border-default px-3 py-1.5 text-[12px] text-text-secondary hover:border-border-strong hover:text-text-primary disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Send className="h-3 w-3" />
            Send
          </button>
        </div>
        {sendStatus && (
          <p className="font-mono text-[11px] text-text-tertiary">{sendStatus}</p>
        )}
      </div>
    </div>
  );
}
