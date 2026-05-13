import { useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { SettingsSection } from './SettingsSection';
import { useSpend } from '@/stores/spend';
import type { SpendLimits } from '@shared/types';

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

interface PriceRow {
  model: string;
  input: string;
  output: string;
}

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

  // Local form state — seeded from status on first hydration.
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
