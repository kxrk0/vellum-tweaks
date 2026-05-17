import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Plus, Trash2 } from 'lucide-react';
import { SettingsSection } from './SettingsSection';
import { useSpend } from '@/stores/spend';
import type { SpendBreakdown, SpendDayPoint, SpendLimits, SpendModelRow, SpendChatRow, SpendToolRow, SpendWindow } from '@shared/types';
import { SpendLineChart } from '../chart/SpendLineChart';

function fmt(n: number): string {
  return n.toLocaleString();
}

function pct(used: number, limit: number | null): number {
  if (!limit) return 0;
  return Math.min(1, used / limit);
}

function UsageTile({
  label,
  used,
  limit,
  usd,
}: {
  label: string;
  used: number;
  limit: number | null;
  usd?: number;
}) {
  const ratio = pct(used, limit);
  const blocked = limit !== null && used >= limit;
  const warn = !blocked && ratio >= 0.8;

  return (
    <div className="vlm-surface-card flex flex-col gap-3 p-4">
      <div className="flex items-baseline justify-between">
        <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-text-muted">{label}</span>
        {usd !== undefined && (
          <span className="text-[11px] text-text-tertiary">~${usd.toFixed(2)}</span>
        )}
      </div>

      <div className="flex items-baseline gap-1.5">
        <span className={`text-[22px] font-semibold tabular-nums tracking-[-0.02em] ${blocked ? 'text-[#e05555]' : warn ? 'text-text-secondary' : 'text-text-primary'}`}>
          {fmt(used)}
        </span>
        {limit !== null && (
          <span className="text-[13px] text-text-muted">/ {fmt(limit)}</span>
        )}
        <span className="text-[11px] text-text-muted">tokens</span>
      </div>

      {limit !== null && (
        <div className="h-1 overflow-hidden rounded-full bg-bg-overlay">
          <div
            className={`h-full rounded-full transition-all duration-300 ${
              blocked ? 'bg-[#e05555]' : warn ? 'bg-text-tertiary' : 'bg-text-primary'
            }`}
            style={{ width: `${Math.round(ratio * 100)}%` }}
          />
        </div>
      )}

      {limit === null && (
        <span className="text-[11px] text-text-muted">No limit set</span>
      )}
    </div>
  );
}

// ── Collapsible section shell ─────────────────────────────────────────────────

function CollapseSection({
  title,
  defaultOpen = false,
  children,
}: {
  title: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="vlm-surface-card overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between px-4 py-3 text-left"
      >
        <span className="font-mono text-[11px] uppercase tracking-[0.12em] text-text-secondary">
          {title}
        </span>
        {open
          ? <ChevronDown className="h-3.5 w-3.5 text-text-muted" />
          : <ChevronRight className="h-3.5 w-3.5 text-text-muted" />
        }
      </button>
      {open && <div className="border-t border-border-faint">{children}</div>}
    </div>
  );
}

// ── Empty state ───────────────────────────────────────────────────────────────

function EmptyState({ message }: { message: string }) {
  return (
    <div className="px-4 py-5 text-center text-[11.5px] text-text-muted">{message}</div>
  );
}

// ── Model breakdown table ─────────────────────────────────────────────────────

function ModelTable({ rows, hasPricing }: { rows: SpendModelRow[]; hasPricing: boolean }) {
  if (rows.length === 0) return <EmptyState message="No usage in this window yet." />;
  return (
    <table className="w-full text-[11.5px]">
      <thead>
        <tr className="border-b border-border-faint">
          <th className="px-4 py-2 text-left font-mono text-[10px] uppercase tracking-[0.12em] text-text-muted">Model</th>
          <th className="px-4 py-2 text-left font-mono text-[10px] uppercase tracking-[0.12em] text-text-muted">Provider</th>
          <th className="px-4 py-2 text-right font-mono text-[10px] uppercase tracking-[0.12em] text-text-muted">Tokens</th>
          {hasPricing && <th className="px-4 py-2 text-right font-mono text-[10px] uppercase tracking-[0.12em] text-text-muted">$</th>}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={`${row.provider}::${row.model}`} className="border-b border-border-faint last:border-0 hover:bg-bg-elevated/50">
            <td className="px-4 py-2 font-mono text-text-primary">{row.model}</td>
            <td className="px-4 py-2 text-text-tertiary">{row.provider}</td>
            <td className="px-4 py-2 text-right tabular-nums text-text-secondary">{fmt(row.total)}</td>
            {hasPricing && (
              <td className="px-4 py-2 text-right tabular-nums text-text-tertiary">
                {row.usd !== undefined ? `$${row.usd.toFixed(2)}` : ''}
              </td>
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// ── Chat breakdown table ──────────────────────────────────────────────────────

function ChatTable({ rows, hasPricing }: { rows: SpendChatRow[]; hasPricing: boolean }) {
  if (rows.length === 0) return <EmptyState message="No usage in this window yet." />;
  return (
    <table className="w-full text-[11.5px]">
      <thead>
        <tr className="border-b border-border-faint">
          <th className="px-4 py-2 text-left font-mono text-[10px] uppercase tracking-[0.12em] text-text-muted">Chat</th>
          <th className="px-4 py-2 text-right font-mono text-[10px] uppercase tracking-[0.12em] text-text-muted">Tokens</th>
          {hasPricing && <th className="px-4 py-2 text-right font-mono text-[10px] uppercase tracking-[0.12em] text-text-muted">$</th>}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.chatId} className="border-b border-border-faint last:border-0 hover:bg-bg-elevated/50">
            <td className="max-w-[240px] truncate px-4 py-2 text-text-primary">{row.chatTitle}</td>
            <td className="px-4 py-2 text-right tabular-nums text-text-secondary">{fmt(row.tokens)}</td>
            {hasPricing && (
              <td className="px-4 py-2 text-right tabular-nums text-text-tertiary">
                {row.usd !== undefined ? `$${row.usd.toFixed(2)}` : ''}
              </td>
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// ── Tool breakdown table ──────────────────────────────────────────────────────

function ToolTable({ rows }: { rows: SpendToolRow[] }) {
  if (rows.length === 0) return <EmptyState message="No usage in this window yet." />;
  return (
    <table className="w-full text-[11.5px]">
      <thead>
        <tr className="border-b border-border-faint">
          <th className="px-4 py-2 text-left font-mono text-[10px] uppercase tracking-[0.12em] text-text-muted">Tool</th>
          <th className="px-4 py-2 text-right font-mono text-[10px] uppercase tracking-[0.12em] text-text-muted">Calls</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.toolName} className="border-b border-border-faint last:border-0 hover:bg-bg-elevated/50">
            <td className="px-4 py-2 font-mono text-text-primary">{row.toolName}</td>
            <td className="px-4 py-2 text-right tabular-nums text-text-secondary">{fmt(row.calls)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// ── Window toggle ─────────────────────────────────────────────────────────────

function WindowToggle({ value, onChange }: { value: SpendWindow; onChange: (w: SpendWindow) => void }) {
  return (
    <div className="inline-flex rounded-md border border-border-faint">
      {(['today', 'month'] as const).map((w) => (
        <button
          key={w}
          type="button"
          onClick={() => onChange(w)}
          className={`px-3 py-1 text-[11px] font-mono uppercase tracking-[0.1em] transition-colors first:rounded-l-md last:rounded-r-md ${
            value === w ? 'bg-bg-overlay text-text-primary' : 'text-text-muted hover:text-text-secondary'
          }`}
        >
          {w === 'today' ? 'Today' : 'Month'}
        </button>
      ))}
    </div>
  );
}

// ── Breakdown panels ──────────────────────────────────────────────────────────

function BreakdownPanels({ hasPricing }: { hasPricing: boolean }) {
  const [spendWindow, setSpendWindow] = useState<SpendWindow>('today');
  const [breakdown, setBreakdown] = useState<SpendBreakdown | null>(null);
  const [loading, setLoading] = useState(false);
  const loadedFor = useRef<SpendWindow | null>(null);

  const load = useCallback(async (w: SpendWindow) => {
    setLoading(true);
    try {
      const result = await window.api.spend.breakdown(w);
      setBreakdown(result);
      loadedFor.current = w;
    } catch { /* best effort */ } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(spendWindow);
  }, [spendWindow, load]);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <span className="text-[12px] font-medium text-text-tertiary">Usage breakdown</span>
        <WindowToggle value={spendWindow} onChange={setSpendWindow} />
      </div>

      {loading && loadedFor.current !== spendWindow && (
        <div className="py-3 text-center text-[11px] text-text-muted">Loading…</div>
      )}

      {breakdown && (
        <div className="space-y-2">
          <CollapseSection title="By model" defaultOpen>
            <ModelTable rows={breakdown.byModel} hasPricing={hasPricing} />
          </CollapseSection>
          <CollapseSection title="By chat" defaultOpen={false}>
            <ChatTable rows={breakdown.byChat} hasPricing={hasPricing} />
          </CollapseSection>
          <CollapseSection title="By tool" defaultOpen={false}>
            <ToolTable rows={breakdown.byTool} />
          </CollapseSection>
        </div>
      )}
    </div>
  );
}

// ── Price table row form ──────────────────────────────────────────────────────

interface PriceRow {
  model: string;
  input: string;
  output: string;
}

// ── Daily-series chart ────────────────────────────────────────────────────────

function DailySeriesPanel({ hasPricing }: { hasPricing: boolean }) {
  const [days, setDays] = useState<7 | 30 | 90>(30);
  const [series, setSeries] = useState<SpendDayPoint[]>([]);
  const [metric, setMetric] = useState<'tokens' | 'cost'>(hasPricing ? 'cost' : 'tokens');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setLoading(true);
    window.api.spend
      .dailySeries(days)
      .then(setSeries)
      .catch(() => setSeries([]))
      .finally(() => setLoading(false));
  }, [days]);

  useEffect(() => {
    if (!hasPricing && metric === 'cost') setMetric('tokens');
  }, [hasPricing, metric]);

  const primary = useMemoSeries(series, metric);
  const secondary = useMemoOutputSeries(series, metric);

  const formatValue =
    metric === 'cost'
      ? (n: number) => `$${n.toFixed(2)}`
      : (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(Math.round(n)));

  return (
    <div className="vlm-surface-card p-4 space-y-3">
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="font-mono text-[10px] uppercase tracking-[0.14em] text-text-muted">
            Daily usage
          </div>
          <div className="mt-0.5 text-[12.5px] text-text-secondary">
            {metric === 'cost' ? 'Cost per day' : 'Tokens per day'}{' '}
            <span className="text-text-muted">· last {days} days</span>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {hasPricing && (
            <div className="inline-flex rounded-md border border-border-faint">
              {(['tokens', 'cost'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMetric(m)}
                  className={`px-2.5 py-1 font-mono text-[10.5px] uppercase tracking-[0.1em] transition-colors first:rounded-l-md last:rounded-r-md ${
                    metric === m ? 'bg-bg-overlay text-text-primary' : 'text-text-muted hover:text-text-secondary'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
          )}
          <div className="inline-flex rounded-md border border-border-faint">
            {([7, 30, 90] as const).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDays(d)}
                className={`px-2.5 py-1 font-mono text-[10.5px] uppercase tracking-[0.1em] transition-colors first:rounded-l-md last:rounded-r-md ${
                  days === d ? 'bg-bg-overlay text-text-primary' : 'text-text-muted hover:text-text-secondary'
                }`}
              >
                {d}d
              </button>
            ))}
          </div>
        </div>
      </div>

      {loading && series.length === 0 ? (
        <div className="py-6 text-center font-mono text-[11px] text-text-muted">Loading…</div>
      ) : (
        <SpendLineChart
          primary={primary}
          secondary={metric === 'tokens' ? secondary : undefined}
          formatValue={formatValue}
          height={180}
          ariaLabel={metric === 'cost' ? 'Daily spend in USD' : 'Daily token usage'}
        />
      )}

      {metric === 'tokens' && (
        <div className="flex items-center gap-4 font-mono text-[10px] uppercase tracking-[0.1em] text-text-muted">
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-px w-3" style={{ background: 'var(--text-primary)' }} />
            Total
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              className="inline-block h-px w-3"
              style={{
                background: 'var(--text-tertiary)',
                backgroundImage: 'repeating-linear-gradient(90deg, var(--text-tertiary) 0 2px, transparent 2px 4px)',
              }}
            />
            Output only
          </span>
        </div>
      )}
    </div>
  );
}

function useMemoSeries(series: SpendDayPoint[], metric: 'tokens' | 'cost') {
  return series.map((p) => ({
    date: p.date,
    value: metric === 'cost' ? (p.usd ?? 0) : p.total,
  }));
}

function useMemoOutputSeries(series: SpendDayPoint[], metric: 'tokens' | 'cost') {
  if (metric === 'cost') return [];
  return series.map((p) => ({ date: p.date, value: p.output }));
}

// ── Main section ──────────────────────────────────────────────────────────────

export function SpendLimitsSection() {
  const status = useSpend((s) => s.status);
  const hydrated = useSpend((s) => s.hydrated);
  const init = useSpend((s) => s.init);
  const setLimits = useSpend((s) => s.setLimits);

  useEffect(() => {
    let unsub: (() => void) | undefined;
    init().then((fn) => { unsub = fn; }).catch(() => {});
    return () => { unsub?.(); };
  }, [init]);

  const [daily, setDaily] = useState('');
  const [monthly, setMonthly] = useState('');
  const [threshold, setThreshold] = useState(0.8);
  const [priceRows, setPriceRows] = useState<PriceRow[]>([]);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!hydrated || !status) return;
    const { limits } = status;
    setDaily(limits.dailyTokens !== null ? String(limits.dailyTokens) : '');
    setMonthly(limits.monthlyTokens !== null ? String(limits.monthlyTokens) : '');
    setThreshold(limits.warnThreshold);
    if (limits.priceTable) {
      setPriceRows(
        Object.entries(limits.priceTable).map(([model, p]) => ({
          model,
          input: String(p.input),
          output: String(p.output),
        }))
      );
    }
  }, [hydrated]);

  const handleSave = async () => {
    setSaving(true);
    const patch: Partial<SpendLimits> = {
      dailyTokens: daily.trim() ? parseInt(daily, 10) : null,
      monthlyTokens: monthly.trim() ? parseInt(monthly, 10) : null,
      warnThreshold: threshold,
    };
    if (priceRows.length > 0) {
      const table: Record<string, { input: number; output: number }> = {};
      for (const row of priceRows) {
        if (row.model.trim()) {
          table[row.model.trim()] = {
            input: parseFloat(row.input) || 0,
            output: parseFloat(row.output) || 0,
          };
        }
      }
      patch.priceTable = table;
    } else {
      patch.priceTable = undefined;
    }
    await setLimits(patch);
    setSaving(false);
    setSaved(true);
    setTimeout(() => setSaved(false), 1600);
  };

  const addPriceRow = () => {
    setPriceRows((r) => [...r, { model: '', input: '3.00', output: '15.00' }]);
  };

  const removePriceRow = (i: number) => {
    setPriceRows((r) => r.filter((_, idx) => idx !== i));
  };

  const updatePriceRow = (i: number, field: keyof PriceRow, value: string) => {
    setPriceRows((r) => r.map((row, idx) => idx === i ? { ...row, [field]: value } : row));
  };

  const today = status?.usage.today;
  const month = status?.usage.month;
  const limits = status?.limits;
  const hasPricing = Boolean(limits?.priceTable && Object.keys(limits.priceTable).length > 0);

  return (
    <SettingsSection
      title="Spend Limits"
      description="Cap daily and monthly token consumption. When a cap is reached, new LLM requests are blocked until the period resets."
    >
      <div className="space-y-6">
        {/* Usage tiles */}
        <div className="grid grid-cols-2 gap-3">
          <UsageTile
            label="Today"
            used={today?.total ?? 0}
            limit={limits?.dailyTokens ?? null}
            usd={today ? status?.usage.todayUsd : undefined}
          />
          <UsageTile
            label="This month"
            used={month?.total ?? 0}
            limit={limits?.monthlyTokens ?? null}
            usd={month ? status?.usage.monthUsd : undefined}
          />
        </div>

        {/* Daily usage chart */}
        <DailySeriesPanel hasPricing={hasPricing} />

        {/* Breakdown panels */}
        <BreakdownPanels hasPricing={hasPricing} />

        {/* Limits form */}
        <div className="vlm-surface-card divide-y divide-border-faint">
          <div className="flex items-center justify-between px-4 py-3">
            <div>
              <div className="text-[13px] font-medium text-text-primary">Daily token limit</div>
              <div className="mt-0.5 text-[11.5px] text-text-tertiary">Leave blank for no limit.</div>
            </div>
            <input
              type="number"
              min={1000}
              value={daily}
              onChange={(e) => setDaily(e.target.value)}
              placeholder="e.g. 500000"
              className="h-8 w-28 rounded-md border border-border bg-bg-elevated px-2.5 text-right text-[12.5px] text-text-primary outline-none placeholder:text-text-muted focus:border-border-strong"
            />
          </div>

          <div className="flex items-center justify-between px-4 py-3">
            <div>
              <div className="text-[13px] font-medium text-text-primary">Monthly token limit</div>
              <div className="mt-0.5 text-[11.5px] text-text-tertiary">Leave blank for no limit.</div>
            </div>
            <input
              type="number"
              min={1000}
              value={monthly}
              onChange={(e) => setMonthly(e.target.value)}
              placeholder="e.g. 5000000"
              className="h-8 w-28 rounded-md border border-border bg-bg-elevated px-2.5 text-right text-[12.5px] text-text-primary outline-none placeholder:text-text-muted focus:border-border-strong"
            />
          </div>

          <div className="flex items-center justify-between px-4 py-3">
            <div>
              <div className="text-[13px] font-medium text-text-primary">Warning threshold</div>
              <div className="mt-0.5 text-[11.5px] text-text-tertiary">Show banner when usage exceeds this fraction.</div>
            </div>
            <div className="flex items-center gap-2">
              <span className="w-10 text-right text-[12px] text-text-secondary tabular-nums">
                {Math.round(threshold * 100)}%
              </span>
              <input
                type="range"
                min={0.5}
                max={1}
                step={0.05}
                value={threshold}
                onChange={(e) => setThreshold(parseFloat(e.target.value))}
                className="w-24 accent-white"
              />
            </div>
          </div>
        </div>

        {/* Price table */}
        <div>
          <div className="mb-2 flex items-center justify-between">
            <div>
              <div className="text-[12px] font-medium text-text-secondary">USD price table</div>
              <div className="text-[11px] text-text-muted">Per-model pricing for estimated cost display. $ per 1M tokens.</div>
            </div>
            <button
              type="button"
              onClick={addPriceRow}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-border-faint px-2.5 text-[11px] text-text-tertiary transition-colors hover:border-border-default hover:text-text-secondary"
            >
              <Plus className="h-3 w-3" />
              Add
            </button>
          </div>

          {priceRows.length > 0 && (
            <div className="vlm-surface-card divide-y divide-border-faint">
              {priceRows.map((row, i) => (
                <div key={i} className="flex items-center gap-2 px-3 py-2">
                  <input
                    value={row.model}
                    onChange={(e) => updatePriceRow(i, 'model', e.target.value)}
                    placeholder="model-id"
                    className="h-7 flex-1 rounded border border-border bg-bg-elevated px-2 font-mono text-[11px] text-text-primary outline-none placeholder:text-text-muted focus:border-border-strong"
                  />
                  <input
                    value={row.input}
                    onChange={(e) => updatePriceRow(i, 'input', e.target.value)}
                    placeholder="in $/M"
                    className="h-7 w-20 rounded border border-border bg-bg-elevated px-2 text-right text-[11px] text-text-primary outline-none placeholder:text-text-muted focus:border-border-strong"
                  />
                  <input
                    value={row.output}
                    onChange={(e) => updatePriceRow(i, 'output', e.target.value)}
                    placeholder="out $/M"
                    className="h-7 w-20 rounded border border-border bg-bg-elevated px-2 text-right text-[11px] text-text-primary outline-none placeholder:text-text-muted focus:border-border-strong"
                  />
                  <button
                    type="button"
                    onClick={() => removePriceRow(i)}
                    className="shrink-0 text-text-muted hover:text-danger"
                    aria-label="Remove row"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Save */}
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={saving}
            className="vlm-cta h-8 px-4 text-[12px] disabled:opacity-40"
          >
            {saved ? 'Saved' : saving ? 'Saving…' : 'Save limits'}
          </button>
        </div>
      </div>
    </SettingsSection>
  );
}
