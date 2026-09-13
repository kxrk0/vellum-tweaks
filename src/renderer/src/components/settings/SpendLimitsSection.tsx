import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronRight, Plus, Trash2 } from 'lucide-react';
import { SettingsSection } from './SettingsSection';
import { useSpend } from '@/stores/spend';
import { t } from '@/i18n';
import type {
  SpendBreakdown,
  SpendDayPoint,
  SpendLimits,
  SpendModelRow,
  SpendChatRow,
  SpendToolRow,
  SpendWindow,
} from '@shared/types';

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
        <span className={`text-[22px] font-semibold tabular-nums tracking-[-0.02em] ${blocked ? 'text-[var(--danger)]' : warn ? 'text-text-secondary' : 'text-text-primary'}`}>
          {fmt(used)}
        </span>
        {limit !== null && (
          <span className="text-[13px] text-text-muted">/ {fmt(limit)}</span>
        )}
        <span className="text-[11px] text-text-muted">{t('spendtab.tokens')}</span>
      </div>

      {limit !== null && (
        <div className="h-1 overflow-hidden rounded-full bg-bg-overlay">
          <div
            className={`h-full rounded-full transition-all duration-300 ${
              blocked ? 'bg-[var(--danger)]' : warn ? 'bg-text-tertiary' : 'bg-text-primary'
            }`}
            style={{ width: `${Math.round(ratio * 100)}%` }}
          />
        </div>
      )}

      {limit === null && (
        <span className="text-[11px] text-text-muted">{t('spendtab.noLimit')}</span>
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
        <ChevronRight className={`h-3.5 w-3.5 text-text-muted transition-transform duration-150 motion-reduce:transition-none ${open ? 'rotate-90' : ''}`} />
      </button>
      {open && <div className="vlm-settings-divider">{children}</div>}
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
  if (rows.length === 0) return <EmptyState message={t('spendtab.noUsage')} />;
  return (
    <table className="w-full text-[11.5px]">
      <thead>
        <tr className="border-b border-border-faint">
          <th className="px-4 py-2 text-left font-mono text-[10px] uppercase tracking-[0.12em] text-text-muted">{t('spendtab.colModel')}</th>
          <th className="px-4 py-2 text-left font-mono text-[10px] uppercase tracking-[0.12em] text-text-muted">{t('spendtab.colProvider')}</th>
          <th className="px-4 py-2 text-right font-mono text-[10px] uppercase tracking-[0.12em] text-text-muted">{t('spendtab.colTokens')}</th>
          {hasPricing && <th className="px-4 py-2 text-right font-mono text-[10px] uppercase tracking-[0.12em] text-text-muted">$</th>}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={`${row.provider}::${row.model}`} className="border-b border-border-faint transition-colors duration-[160ms] ease-[var(--ease-out-soft)] last:border-0 hover:bg-bg-elevated/50">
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
  if (rows.length === 0) return <EmptyState message={t('spendtab.noUsage')} />;
  return (
    <table className="w-full text-[11.5px]">
      <thead>
        <tr className="border-b border-border-faint">
          <th className="px-4 py-2 text-left font-mono text-[10px] uppercase tracking-[0.12em] text-text-muted">{t('spendtab.colChat')}</th>
          <th className="px-4 py-2 text-right font-mono text-[10px] uppercase tracking-[0.12em] text-text-muted">{t('spendtab.colTokens')}</th>
          {hasPricing && <th className="px-4 py-2 text-right font-mono text-[10px] uppercase tracking-[0.12em] text-text-muted">$</th>}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.chatId} className="border-b border-border-faint transition-colors duration-[160ms] ease-[var(--ease-out-soft)] last:border-0 hover:bg-bg-elevated/50">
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
  if (rows.length === 0) return <EmptyState message={t('spendtab.noUsage')} />;
  return (
    <table className="w-full text-[11.5px]">
      <thead>
        <tr className="border-b border-border-faint">
          <th className="px-4 py-2 text-left font-mono text-[10px] uppercase tracking-[0.12em] text-text-muted">{t('spendtab.colTool')}</th>
          <th className="px-4 py-2 text-right font-mono text-[10px] uppercase tracking-[0.12em] text-text-muted">{t('spendtab.colCalls')}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.toolName} className="border-b border-border-faint transition-colors duration-[160ms] ease-[var(--ease-out-soft)] last:border-0 hover:bg-bg-elevated/50">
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
          className={`px-3 py-1 text-[11px] font-mono uppercase tracking-[0.1em] transition-colors duration-200 ease-[var(--ease-out-soft)] first:rounded-l-md last:rounded-r-md ${
            value === w
              ? 'bg-bg-overlay text-text-primary shadow-[var(--shadow-panel)]'
              : 'text-text-muted hover:text-text-secondary'
          }`}
        >
          {w === 'today' ? t('spend.today') : t('spendtab.month')}
        </button>
      ))}
    </div>
  );
}

// ── Spend trend (14-day SVG bar chart) ────────────────────────────────────────
//
// Standalone SVG — no external chart lib, no canvas. Bars scale to the max
// total in the window so a single huge day doesn't flatten the rest. Today's
// bar gets the white accent; older days fade to muted. Hover shows the date
// + token + USD total in a tooltip via title attr (matches the rest of the
// settings surface — no extra popover machinery).

function formatTokensShort(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1000) return `${Math.round(n / 1000)}k`;
  return `${n}`;
}

function isoToShortLabel(iso: string): string {
  // "2026-05-19" → "5/19"; cheap, locale-free, fits the monokrom aesthetic.
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  return `${parseInt(m[2]!, 10)}/${parseInt(m[3]!, 10)}`;
}

function SpendTrendChart({ hasPricing }: { hasPricing: boolean }) {
  const [series, setSeries] = useState<SpendDayPoint[] | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    const api = window.api?.spend;
    if (!api) return;
    let cancelled = false;
    const fetchSeries = (): void => {
      void api
        .dailySeries(14)
        .then((s) => {
          if (!cancelled) {
            setSeries(s);
            setError(false);
          }
        })
        .catch(() => {
          if (!cancelled) setError(true);
        });
    };
    fetchSeries();
    // Refresh trend whenever the SpendManager broadcasts a fresh status —
    // keeps the chart in sync with the usage tiles above without a manual
    // refresh button.
    const unsub = api.onChanged(() => fetchSeries());
    return () => {
      cancelled = true;
      unsub();
    };
  }, []);

  if (error) return null;
  if (series === null) {
    return (
      <div className="vlm-surface-card px-4 py-3 text-[11px] text-text-muted">
        Loading 14-day trend…
      </div>
    );
  }
  if (series.length === 0 || series.every((p) => p.total === 0)) {
    return null;
  }

  // Pad to exactly 14 entries — backend may return only days with usage. We
  // build the date window on the renderer side so empty days draw as gaps
  // rather than collapsing the X axis.
  const byDate = new Map(series.map((p) => [p.date, p] as const));
  const padded: SpendDayPoint[] = [];
  const now = new Date();
  for (let i = 13; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - i));
    const iso = d.toISOString().slice(0, 10);
    padded.push(byDate.get(iso) ?? { date: iso, input: 0, output: 0, total: 0 });
  }

  const max = padded.reduce((m, p) => (p.total > m ? p.total : m), 0);
  const totalTokens = padded.reduce((s, p) => s + p.total, 0);
  const totalUsd = padded.reduce((s, p) => s + (p.usd ?? 0), 0);

  // End-of-month linear projection — averages the visible 14-day window,
  // multiplies by remaining days in the current calendar month, and adds to
  // month-to-date. Same shape as HubSpendChip's tooltip forecast; surfaced
  // here so the user can sanity-check the projection against the bars.
  const avgDayTokens = totalTokens / padded.length;
  const today = new Date();
  const daysInMonth = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate();
  const daysRemaining = Math.max(0, daysInMonth - today.getDate());
  // Month-to-date in this window only covers the trailing 14 days, so use
  // the displayed window's MTD slice (entries whose ISO month matches the
  // current month) rather than the entire 14-day total.
  const currentIsoMonth = today.toISOString().slice(0, 7); // YYYY-MM
  const mtdTokens = padded
    .filter((p) => p.date.startsWith(currentIsoMonth))
    .reduce((s, p) => s + p.total, 0);
  const mtdUsd = padded
    .filter((p) => p.date.startsWith(currentIsoMonth))
    .reduce((s, p) => s + (p.usd ?? 0), 0);
  const projectedTokens = mtdTokens + Math.round(avgDayTokens * daysRemaining);
  const usdPerToken = totalTokens > 0 ? totalUsd / totalTokens : 0;
  const projectedUsd = mtdUsd + projectedTokens * usdPerToken;
  const showForecast = padded.length >= 3 && avgDayTokens > 0 && daysRemaining > 0;

  // Layout — fixed viewBox so it scales cleanly. 14 bars + 13 gaps inside
  // 280 wide; 88px chart height + 14px label band.
  const w = 280;
  const h = 88;
  const labelH = 14;
  const slotW = w / 14;
  const barW = slotW * 0.62;
  const todayIdx = padded.length - 1;

  return (
    <div className="vlm-surface-card flex flex-col gap-3 px-4 py-3">
      <div className="flex items-baseline justify-between">
        <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-text-muted">
          14-day trend
        </span>
        <span className="font-mono text-[11px] tabular-nums text-text-tertiary">
          {formatTokensShort(totalTokens)} tok
          {hasPricing && totalUsd > 0 && ` · $${totalUsd.toFixed(2)}`}
        </span>
      </div>

      <svg
        viewBox={`0 0 ${w} ${h + labelH}`}
        width="100%"
        height={h + labelH}
        role="img"
        aria-label={`Daily token totals for the last 14 days, max ${formatTokensShort(max)} tokens.`}
        className="overflow-visible"
      >
        {/* baseline */}
        <line
          x1={0}
          x2={w}
          y1={h}
          y2={h}
          stroke="var(--border-faint)"
          strokeWidth={1}
          shapeRendering="crispEdges"
        />

        {padded.map((p, i) => {
          const barH = max === 0 ? 0 : Math.max(2, (p.total / max) * (h - 4));
          const x = i * slotW + (slotW - barW) / 2;
          const y = h - barH;
          const isToday = i === todayIdx;
          const tooltip =
            `${p.date}: ${formatTokensShort(p.total)} tokens` +
            (hasPricing && (p.usd ?? 0) > 0 ? ` · $${(p.usd ?? 0).toFixed(2)}` : '');
          return (
            <g key={p.date}>
              <rect
                x={x}
                y={y}
                width={barW}
                height={barH}
                rx={1}
                fill={isToday ? 'var(--text-primary)' : 'var(--text-muted)'}
                opacity={isToday ? 1 : 0.55}
              >
                <title>{tooltip}</title>
              </rect>
              {/* sparse x-axis labels: today, mid, leftmost */}
              {(i === 0 || i === todayIdx || i === Math.floor(padded.length / 2)) && (
                <text
                  x={x + barW / 2}
                  y={h + labelH - 3}
                  textAnchor="middle"
                  fontFamily="'Geist Mono Variable', monospace"
                  fontSize={9}
                  fill={isToday ? 'var(--text-secondary)' : 'var(--text-muted)'}
                  style={{ letterSpacing: '0.06em' }}
                >
                  {isoToShortLabel(p.date)}
                </text>
              )}
            </g>
          );
        })}
      </svg>

      {showForecast && (
        <div className="vlm-settings-divider flex items-baseline justify-between pt-2 font-mono text-[10.5px] text-text-muted">
          <span>
            Forecast (avg × {daysRemaining}d left)
          </span>
          <span className="tabular-nums text-text-tertiary">
            ~{formatTokensShort(projectedTokens)} tok
            {hasPricing && projectedUsd > 0 && ` · $${projectedUsd.toFixed(2)}`}
            <span className="text-text-muted"> by {currentIsoMonth.slice(5)}/{String(daysInMonth).padStart(2, '0')}</span>
          </span>
        </div>
      )}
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
        <span className="text-[12px] font-medium text-text-tertiary">{t('spendtab.usageBreakdown')}</span>
        <WindowToggle value={spendWindow} onChange={setSpendWindow} />
      </div>

      {loading && loadedFor.current !== spendWindow && (
        <div className="py-3 text-center text-[11px] text-text-muted">{t('common.loading')}</div>
      )}

      {breakdown && (
        <div className="space-y-2">
          <CollapseSection title={t('spendtab.byModel')} defaultOpen>
            <ModelTable rows={breakdown.byModel} hasPricing={hasPricing} />
          </CollapseSection>
          <CollapseSection title={t('spendtab.byChat')} defaultOpen={false}>
            <ChatTable rows={breakdown.byChat} hasPricing={hasPricing} />
          </CollapseSection>
          <CollapseSection title={t('spendtab.byTool')} defaultOpen={false}>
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
    // `status` is read and deliberately not a dependency: the poller replaces
    // it every few seconds, and re-running this would overwrite a number the
    // user is in the middle of typing. The form is seeded once, when the store
    // first hydrates, and is the authority on its own contents after that.
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
      title={t('spendtab.title')}
      description={t('spendtab.desc')}
    >
      <div className="space-y-6">
        {/* Usage tiles */}
        <div className="grid grid-cols-2 gap-3">
          <UsageTile
            label={t('spend.today')}
            used={today?.total ?? 0}
            limit={limits?.dailyTokens ?? null}
            usd={today ? status?.usage.todayUsd : undefined}
          />
          <UsageTile
            label={t('spend.thisMonth')}
            used={month?.total ?? 0}
            limit={limits?.monthlyTokens ?? null}
            usd={month ? status?.usage.monthUsd : undefined}
          />
        </div>

        {/* 14-day trend chart */}
        <SpendTrendChart hasPricing={hasPricing} />

        {/* Breakdown panels */}
        <BreakdownPanels hasPricing={hasPricing} />

        {/* Limits form */}
        <div className="vlm-surface-card divide-y divide-border-faint">
          <div className="flex items-center justify-between px-4 py-3">
            <div>
              <div className="text-[13px] font-medium text-text-primary">{t('spendtab.dailyLimit')}</div>
              <div className="mt-0.5 text-[11.5px] text-text-tertiary">{t('spendtab.blankNoLimit')}</div>
            </div>
            <input
              type="number"
              min={1000}
              value={daily}
              onChange={(e) => setDaily(e.target.value)}
              placeholder={t('spendtab.dailyExample')}
              className="h-8 w-28 rounded-md border border-border bg-bg-elevated px-2.5 text-right text-[12.5px] text-text-primary outline-none placeholder:text-text-muted focus:border-border-strong"
            />
          </div>

          <div className="flex items-center justify-between px-4 py-3">
            <div>
              <div className="text-[13px] font-medium text-text-primary">{t('spendtab.monthlyLimit')}</div>
              <div className="mt-0.5 text-[11.5px] text-text-tertiary">{t('spendtab.blankNoLimit')}</div>
            </div>
            <input
              type="number"
              min={1000}
              value={monthly}
              onChange={(e) => setMonthly(e.target.value)}
              placeholder={t('spendtab.monthlyExample')}
              className="h-8 w-28 rounded-md border border-border bg-bg-elevated px-2.5 text-right text-[12.5px] text-text-primary outline-none placeholder:text-text-muted focus:border-border-strong"
            />
          </div>

          <div className="flex items-center justify-between px-4 py-3">
            <div>
              <div className="text-[13px] font-medium text-text-primary">{t('spendtab.warnThreshold')}</div>
              <div className="mt-0.5 text-[11.5px] text-text-tertiary">{t('spendtab.warnDesc')}</div>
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
              <div className="text-[12px] font-medium text-text-secondary">{t('spendtab.priceTable')}</div>
              <div className="text-[11px] text-text-muted">{t('spendtab.priceDesc')}</div>
            </div>
            <button
              type="button"
              onClick={addPriceRow}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-border-faint px-2.5 text-[11px] text-text-tertiary transition-colors hover:border-border-default hover:text-text-secondary"
            >
              <Plus className="h-3 w-3" />
              {t('common.add')}
            </button>
          </div>

          {priceRows.length > 0 && (
            <div className="vlm-surface-card divide-y divide-border-faint">
              {priceRows.map((row, i) => (
                <div key={i} className="flex items-center gap-2 px-3 py-2">
                  <input
                    value={row.model}
                    onChange={(e) => updatePriceRow(i, 'model', e.target.value)}
                    placeholder={t('spendtab.modelId')}
                    className="h-7 flex-1 rounded border border-border bg-bg-elevated px-2 font-mono text-[11px] text-text-primary outline-none placeholder:text-text-muted focus:border-border-strong"
                  />
                  <input
                    value={row.input}
                    onChange={(e) => updatePriceRow(i, 'input', e.target.value)}
                    placeholder={t('spendtab.inPrice')}
                    className="h-7 w-20 rounded border border-border bg-bg-elevated px-2 text-right text-[11px] text-text-primary outline-none placeholder:text-text-muted focus:border-border-strong"
                  />
                  <input
                    value={row.output}
                    onChange={(e) => updatePriceRow(i, 'output', e.target.value)}
                    placeholder={t('spendtab.outPrice')}
                    className="h-7 w-20 rounded border border-border bg-bg-elevated px-2 text-right text-[11px] text-text-primary outline-none placeholder:text-text-muted focus:border-border-strong"
                  />
                  <button
                    type="button"
                    onClick={() => removePriceRow(i)}
                    className="shrink-0 text-text-muted hover:text-danger"
                    aria-label={t('common.remove')}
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
            {saved ? t('webtab.saved') : saving ? t('onbf.saving') : t('spendtab.saveLimits')}
          </button>
        </div>
      </div>
    </SettingsSection>
  );
}
