import { useEffect, useMemo, useRef, useState } from 'react';
import { Download, FileJson, Search, Trash2, ChevronDown, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/cn';
import type { AuditLLMRequest } from '@shared/types';

const PAGE_SIZE = 100;

// ── helpers ──────────────────────────────────────────────────────────────────

function fmtTime(ts: number): string {
  return new Date(ts).toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

function fmtDate(ts: number): string {
  return new Date(ts).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  });
}

function todayStart(): number {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

// ── sub-components ───────────────────────────────────────────────────────────

const STATUS_STYLE: Record<AuditLLMRequest['status'], string> = {
  success: 'text-text-tertiary',
  error:   'text-[#b16161]',
  blocked: 'text-[#a08060]',
};

function StatusPill({ status }: { status: AuditLLMRequest['status'] }) {
  return (
    <span className={cn('font-mono text-[10.5px] uppercase tracking-[0.08em]', STATUS_STYLE[status])}>
      {status}
    </span>
  );
}

function AuditRow({ record }: { record: AuditLLMRequest }) {
  const [expanded, setExpanded] = useState(false);
  const isError = record.status !== 'success';

  return (
    <>
      <tr
        className={cn('vlm-audit-row cursor-pointer select-none', isError && 'is-error')}
        onClick={() => setExpanded((v) => !v)}
      >
        <td className="whitespace-nowrap">
          <span title={new Date(record.ts).toISOString()}>
            {fmtDate(record.ts)} {fmtTime(record.ts)}
          </span>
        </td>
        <td>{record.provider}</td>
        <td className="max-w-[140px] truncate" title={record.model}>{record.model}</td>
        <td className="text-right">{record.inputTokens ?? '—'}</td>
        <td className="text-right">{record.outputTokens ?? '—'}</td>
        <td className="text-right">{record.redactionCount > 0
          ? <span className="text-[#a08060]">{record.redactionCount}</span>
          : record.redactionCount}
        </td>
        <td>
          <StatusPill status={record.status} />
        </td>
        <td className="w-5">
          {expanded
            ? <ChevronDown className="h-3 w-3 text-text-muted" />
            : <ChevronRight className="h-3 w-3 text-text-muted" />}
        </td>
      </tr>
      {expanded && (
        <tr className="bg-bg-elevated/40">
          <td colSpan={8} className="px-3 py-2">
            <div className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 font-mono text-[11px] text-text-tertiary">
              <span className="text-text-muted">sha256</span>
              <span className="break-all text-text-secondary">{record.promptSha256}</span>
              {record.chatId && (
                <>
                  <span className="text-text-muted">chat</span>
                  <span>{record.chatId}</span>
                </>
              )}
              {record.durationMs != null && (
                <>
                  <span className="text-text-muted">duration</span>
                  <span>{record.durationMs} ms</span>
                </>
              )}
              {record.errorKind && (
                <>
                  <span className="text-text-muted">error</span>
                  <span className="text-[#b16161]">{record.errorKind}</span>
                </>
              )}
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

// ── filter types ─────────────────────────────────────────────────────────────

type StatusFilter = AuditLLMRequest['status'] | 'all';

// ── main component ────────────────────────────────────────────────────────────

export function LLMAuditSection() {
  const [records, setRecords] = useState<AuditLLMRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [providerFilter, setProviderFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [modelQuery, setModelQuery] = useState('');
  const [page, setPage] = useState(1);
  const unsubRef = useRef<(() => void) | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const all = await window.api.llmAudit.list({ limit: 200 });
      setRecords(all);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();

    // Subscribe to live records — buffer for 200 ms and flush in one batch
    // so rapid streaming calls don't trigger a state update per chunk.
    let flushTimer: ReturnType<typeof setTimeout> | null = null;
    const pending: AuditLLMRequest[] = [];

    const flush = (): void => {
      flushTimer = null;
      if (pending.length === 0) return;
      const batch = pending.splice(0);
      setRecords((prev) => [...batch, ...prev].slice(0, 200));
    };

    unsubRef.current = window.api.llmAudit.onRecorded((r) => {
      pending.push(r);
      if (!flushTimer) flushTimer = setTimeout(flush, 200);
    });

    return () => {
      if (flushTimer) clearTimeout(flushTimer);
      unsubRef.current?.();
    };
  }, []);

  // Derived stats (today only).
  const ts0 = todayStart();
  const todayRecords = records.filter((r) => r.ts >= ts0);
  const todayRequests = todayRecords.length;
  const todayTokens = todayRecords.reduce(
    (acc, r) => acc + (r.inputTokens ?? 0) + (r.outputTokens ?? 0),
    0
  );
  const todayRedactions = todayRecords.reduce((acc, r) => acc + r.redactionCount, 0);

  // Provider pills.
  const providers = ['all', ...Array.from(new Set(records.map((r) => r.provider)))];

  // Filtered view.
  const filtered = useMemo(() => {
    const q = modelQuery.trim().toLowerCase();
    return records.filter((r) => {
      if (providerFilter !== 'all' && r.provider !== providerFilter) return false;
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (q) {
        const hay = `${r.model} ${r.chatId ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [records, providerFilter, statusFilter, modelQuery]);

  // Visible page slice.
  const visible = useMemo(() => filtered.slice(0, page * PAGE_SIZE), [filtered, page]);
  const hasMore = filtered.length > visible.length;

  // Reset page whenever filters change so the user lands on top results.
  useEffect(() => {
    setPage(1);
  }, [providerFilter, statusFilter, modelQuery]);

  const handleClear = async () => {
    await window.api.llmAudit.clear();
    setRecords([]);
  };

  const handleExportJson = async () => {
    const json = await window.api.llmAudit.exportJson();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'llm-audit.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportCsv = async () => {
    const csv = await window.api.llmAudit.exportCsv();
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'llm-audit.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-[860px] px-5 py-5">

        {/* Heading */}
        <div className="mb-5">
          <h2 className="text-[22px] font-medium tracking-[-0.02em] text-text-primary">LLM Audit</h2>
          <p className="mt-1 text-[13px] leading-relaxed text-text-secondary">
            Every outbound LLM request is logged below. Vellum never stores prompt content — only metadata and a sha256 hash.
          </p>
        </div>

        {/* Stats row */}
        <div className="mb-5 flex gap-6">
          {[
            { label: 'REQUESTS TODAY', value: todayRequests },
            { label: 'TOKENS TODAY', value: todayTokens.toLocaleString() },
            { label: 'REDACTED TODAY', value: todayRedactions },
          ].map(({ label, value }) => (
            <div key={label} className="flex flex-col gap-0.5">
              <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-text-muted">
                {label}
              </span>
              <span className="font-mono text-[20px] font-medium leading-none tabular-nums text-text-primary">
                {value}
              </span>
            </div>
          ))}
        </div>

        {/* Search row */}
        <div className="mb-2 flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-text-muted" />
            <input
              type="search"
              value={modelQuery}
              onChange={(e) => setModelQuery(e.target.value)}
              placeholder="Filter by model id or chat id…"
              className="h-7 w-full rounded-md border border-border-faint bg-bg-elevated pl-8 pr-3 text-[12px] text-text-primary outline-none placeholder:text-text-muted focus:border-border-strong"
            />
          </div>
          <span className="font-mono text-[10.5px] text-text-muted tabular-nums">
            {filtered.length} / {records.length}
          </span>
        </div>

        {/* Toolbar */}
        <div className="mb-3 flex items-center gap-2">
          {/* Provider pills */}
          <div className="flex flex-wrap gap-1">
            {providers.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setProviderFilter(p)}
                className={cn(
                  'rounded px-2 py-0.5 font-mono text-[10.5px] uppercase tracking-[0.08em] transition-colors',
                  providerFilter === p
                    ? 'bg-white/10 text-text-primary'
                    : 'text-text-muted hover:text-text-secondary'
                )}
              >
                {p}
              </button>
            ))}
          </div>

          <div className="mx-1 h-3 w-px bg-border-faint" />

          {/* Status pills */}
          {(['all', 'success', 'error', 'blocked'] as StatusFilter[]).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setStatusFilter(s)}
              className={cn(
                'rounded px-2 py-0.5 font-mono text-[10.5px] uppercase tracking-[0.08em] transition-colors',
                statusFilter === s
                  ? 'bg-white/10 text-text-primary'
                  : 'text-text-muted hover:text-text-secondary'
              )}
            >
              {s}
            </button>
          ))}

          <div className="flex-1" />

          {/* Export / clear */}
          <button
            type="button"
            title="Export JSON"
            onClick={() => { void handleExportJson(); }}
            className="flex items-center gap-1 rounded px-2 py-1 text-[11px] text-text-tertiary hover:bg-bg-elevated hover:text-text-primary"
          >
            <FileJson className="h-3.5 w-3.5" />
            JSON
          </button>
          <button
            type="button"
            title="Export CSV"
            onClick={() => { void handleExportCsv(); }}
            className="flex items-center gap-1 rounded px-2 py-1 text-[11px] text-text-tertiary hover:bg-bg-elevated hover:text-text-primary"
          >
            <Download className="h-3.5 w-3.5" />
            CSV
          </button>
          <button
            type="button"
            title="Clear log"
            onClick={() => { void handleClear(); }}
            className="flex items-center gap-1 rounded px-2 py-1 text-[11px] text-text-tertiary hover:bg-bg-elevated hover:text-[#b16161]"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Clear
          </button>
        </div>

        {/* Table */}
        {loading ? (
          <p className="text-[12px] text-text-muted">Loading…</p>
        ) : visible.length === 0 ? (
          <p className="text-[12px] text-text-muted">No records match the current filters.</p>
        ) : (
          <table className="vlm-audit-table">
            <thead>
              <tr>
                <th>Time</th>
                <th>Provider</th>
                <th>Model</th>
                <th className="text-right">In</th>
                <th className="text-right">Out</th>
                <th className="text-right">Redacted</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {visible.map((r) => (
                <AuditRow key={r.id} record={r} />
              ))}
            </tbody>
          </table>
        )}

        {hasMore && (
          <div className="mt-3 flex justify-center">
            <button
              type="button"
              onClick={() => setPage((p) => p + 1)}
              className="rounded-md border border-border-faint px-3 py-1.5 font-mono text-[11px] text-text-tertiary transition-colors hover:border-border hover:text-text-primary"
            >
              Load {Math.min(PAGE_SIZE, filtered.length - visible.length)} more
              <span className="ml-1 text-text-muted">
                ({visible.length} / {filtered.length})
              </span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
