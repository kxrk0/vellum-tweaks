import { useState } from 'react';
import { Activity, ArrowDown, ArrowUp, Loader2, Play } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from './ui/Button';
import { useBenchmark } from '@renderer/stores/benchmark';
import type { BenchmarkResult } from '@shared/types';

interface MetricMeta {
  label: string;
  unit: string;
  /** Lower is better → green when delta < 0 */
  lowerIsBetter: boolean;
  pick: (r: BenchmarkResult) => number | null;
  format: (v: number | null) => string;
}

const METRICS: MetricMeta[] = [
  {
    label: 'Ping (8.8.8.8)',
    unit: 'ms',
    lowerIsBetter: true,
    pick: (r) => r.pingMs,
    format: (v) => (v === null ? '—' : `${v} ms`)
  },
  {
    label: 'İşlem sayısı',
    unit: '',
    lowerIsBetter: true,
    pick: (r) => r.processCount,
    format: (v) => (v === null ? '—' : `${v}`)
  },
  {
    label: 'Çalışan servis',
    unit: '',
    lowerIsBetter: true,
    pick: (r) => r.runningServiceCount,
    format: (v) => (v === null ? '—' : `${v}`)
  },
  {
    label: 'Boş bellek',
    unit: 'MB',
    lowerIsBetter: false,
    pick: (r) => r.freeMemoryMb,
    format: (v) =>
      v === null
        ? '—'
        : v >= 1024
        ? `${(v / 1024).toFixed(1)} GB`
        : `${v} MB`
  }
];

export function BenchmarkPanel() {
  const { history, push, clear } = useBenchmark();
  const [busy, setBusy] = useState(false);

  const last = history[history.length - 1] ?? null;
  const prev = history[history.length - 2] ?? null;

  const run = async () => {
    setBusy(true);
    try {
      const r = await window.api.benchmark.run();
      push(r);
      toast.success('Ölçüm alındı', {
        description: r.pingMs === null ? 'Ping ölçülemedi (ICMP engelli olabilir)' : undefined
      });
    } catch (e) {
      toast.error(`Ölçüm başarısız: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="vlm-rise vlm-rise-4 mb-8">
      <div className="mb-3 flex items-end justify-between">
        <div>
          <h2 className="font-display text-[18px] font-semibold tracking-tight text-text-primary">
            Sistem ölçümleri
          </h2>
          <p className="mt-0.5 text-[12.5px] text-text-secondary">
            Tweak öncesi ve sonrası kıyaslayın. Son ölçüm temel alınır.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {history.length > 0 && (
            <Button variant="ghost" size="sm" onClick={() => clear()}>
              Geçmişi temizle
            </Button>
          )}
          <Button variant="primary" size="md" onClick={run} disabled={busy}>
            {busy ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Play className="h-4 w-4" />
            )}
            {busy ? 'Ölçülüyor…' : 'Ölçüm al'}
          </Button>
        </div>
      </div>

      {history.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border-default bg-bg-surface px-6 py-10 text-center">
          <Activity className="mx-auto mb-2 h-5 w-5 text-text-tertiary" />
          <div className="text-[13.5px] font-medium text-text-primary">
            Henüz ölçüm yok
          </div>
          <p className="mt-1 text-[12px] text-text-secondary">
            Optimize öncesi bir baz ölçüm al, sonra tweak'leri uygula ve yeniden ölç.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {METRICS.map((m) => {
            const cur = last ? m.pick(last) : null;
            const before = prev ? m.pick(prev) : null;
            const delta =
              cur !== null && before !== null ? cur - before : null;
            const improved =
              delta !== null && delta !== 0
                ? m.lowerIsBetter
                  ? delta < 0
                  : delta > 0
                : null;

            return (
              <div
                key={m.label}
                className="aurora-stat relative rounded-xl border border-border-subtle bg-bg-surface p-4"
              >
                <div className="text-[10.5px] font-medium uppercase tracking-[0.14em] text-text-tertiary">
                  {m.label}
                </div>
                <div className="mt-1.5 flex items-baseline gap-1.5">
                  <span className="font-display text-[22px] font-semibold tracking-tight text-text-primary">
                    {m.format(cur)}
                  </span>
                </div>
                {delta !== null && delta !== 0 && (
                  <div
                    className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium"
                    style={{
                      color: improved ? 'var(--success)' : 'var(--danger)'
                    }}
                  >
                    {(m.lowerIsBetter ? delta < 0 : delta > 0) ? (
                      <ArrowDown className="h-3 w-3" />
                    ) : (
                      <ArrowUp className="h-3 w-3" />
                    )}
                    {Math.abs(delta).toFixed(0)} {m.unit}
                  </div>
                )}
                {(delta === 0 || delta === null) && (
                  <div className="mt-1 text-[11px] text-text-tertiary">
                    {prev === null ? 'baz değer' : 'değişiklik yok'}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {history.length > 1 && (
        <div className="mt-3 text-[11px] text-text-tertiary">
          {history.length} ölçüm · son ölçüm{' '}
          {last
            ? new Date(last.ts).toLocaleTimeString('tr-TR', {
                hour: '2-digit',
                minute: '2-digit'
              })
            : ''}
        </div>
      )}
    </section>
  );
}
