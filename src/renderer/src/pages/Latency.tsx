import { useEffect, useMemo, useRef, useState } from 'react';
import { Activity, RefreshCw } from 'lucide-react';
import type { LatencySample, LatencyTargetMeta } from '@shared/types';
import { PageContainer } from '@renderer/components/PageContainer';
import { PageHeader } from '@renderer/components/PageHeader';
import { MarginRail } from '@renderer/components/almanac/MarginRail';
import { LineChart } from '@renderer/components/LineChart';

const WINDOW = 30; // last 30 samples (= last 60s at 2s cadence)
const POLL_INTERVAL_MS = 2_000;

/**
 * Per-target rolling stats. `samples` holds the raw RTTs (or null on
 * loss); `current` is the latest non-null sample, used as the headline
 * number. We compute mean / stddev / loss on read rather than on push so
 * we don't store derived fields that could go stale.
 */
interface TargetSeries {
  samples: (number | null)[];
}

interface Stats {
  current: number | null;
  mean: number | null;
  jitter: number | null;
  lossPct: number;
}

function computeStats(s: TargetSeries): Stats {
  const window = s.samples.slice(-WINDOW);
  const live = window.filter((v): v is number => v !== null);
  const lossCount = window.length - live.length;
  const lossPct = window.length === 0 ? 0 : (lossCount / window.length) * 100;
  if (live.length === 0) {
    return { current: null, mean: null, jitter: null, lossPct };
  }
  const mean = live.reduce((a, b) => a + b, 0) / live.length;
  const variance =
    live.reduce((a, b) => a + (b - mean) * (b - mean), 0) / live.length;
  const jitter = Math.sqrt(variance);
  // The "current" reading is the latest sample regardless of nullness —
  // but if it's null we report the most recent live sample so the headline
  // doesn't blink to "—" on a single dropped probe.
  let current: number | null = null;
  for (let i = window.length - 1; i >= 0; i -= 1) {
    if (window[i] !== null) {
      current = window[i] as number;
      break;
    }
  }
  return { current, mean, jitter, lossPct };
}

function rttHealth(rtt: number | null, loss: number): 'good' | 'ok' | 'bad' {
  if (rtt === null && loss > 50) return 'bad';
  if (rtt === null) return 'ok';
  if (loss > 10) return 'bad';
  if (rtt < 40) return 'good';
  if (rtt < 100) return 'ok';
  return 'bad';
}

export function LatencyPage() {
  const [targets, setTargets] = useState<LatencyTargetMeta[]>([]);
  const [series, setSeries] = useState<Record<string, TargetSeries>>({});
  const [paused, setPaused] = useState(false);
  const [round, setRound] = useState(0);
  const seriesRef = useRef(series);
  seriesRef.current = series;

  // Load target list once on mount.
  useEffect(() => {
    let live = true;
    window.api.latency
      .listTargets()
      .then((list) => {
        if (!live) return;
        setTargets(list);
        const init: Record<string, TargetSeries> = {};
        for (const t of list) init[t.id] = { samples: [] };
        setSeries(init);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

  // Probe loop. Pause kicks the user out of the polling cycle without
  // tearing down state — useful when they want to inspect a snapshot.
  useEffect(() => {
    if (paused || targets.length === 0) return;
    let cancelled = false;
    const tick = async (): Promise<void> => {
      const samples = await window.api.latency.probeAll().catch(() => null);
      if (cancelled || !samples) return;
      setSeries((prev) => {
        const next: Record<string, TargetSeries> = { ...prev };
        for (const s of samples as LatencySample[]) {
          const cur = next[s.id] ?? { samples: [] };
          const updated = [...cur.samples, s.rtt].slice(-WINDOW);
          next[s.id] = { samples: updated };
        }
        return next;
      });
      setRound((r) => r + 1);
    };
    void tick();
    const id = setInterval(tick, POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [paused, targets.length]);

  const stats = useMemo(() => {
    const out: Record<string, Stats> = {};
    for (const t of targets) {
      const s = series[t.id] ?? { samples: [] };
      out[t.id] = computeStats(s);
    }
    return out;
  }, [series, targets]);

  // Aggregate "online" indicator — number of healthy probes / total.
  const goodCount = targets.reduce((n, t) => {
    const st = stats[t.id];
    if (!st) return n;
    return rttHealth(st.current, st.lossPct) === 'good' ? n + 1 : n;
  }, 0);

  return (
    <PageContainer
      rail={
        <MarginRail
          chapter={5}
          label="Gecikme"
          notes={[
            `${goodCount}/${targets.length || '—'}`,
            paused ? 'PAUSE' : 'LIVE',
            `${round}× probe`
          ]}
        />
      }
    >
      <PageHeader
        eyebrow="Gecikme"
        title="canlı."
        titleAccent="Bağlantı kalitesi"
        subtitle="TCP-handshake tabanlı probe — ICMP firewall'larına takılmaz. RTT, jitter (std. sapma), kayıp oranı; her 2 saniyede güncellenir."
      />

      <div className="mb-5 flex items-center justify-between">
        <div className="font-mono text-[10.5px] uppercase tracking-[0.18em] text-text-muted">
          {targets.length} hedef · pencere {WINDOW} örnek
        </div>
        <button
          type="button"
          onClick={() => setPaused((p) => !p)}
          className="vlm-outline-pill-soft inline-flex h-8 items-center gap-1.5 rounded-lg px-3 font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-text-tertiary hover:text-text-primary"
        >
          {paused ? <RefreshCw className="h-3 w-3" /> : <Activity className="h-3 w-3" />}
          {paused ? 'devam' : 'duraklat'}
        </button>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {targets.map((t) => (
          <TargetCard
            key={t.id}
            target={t}
            series={series[t.id] ?? { samples: [] }}
            stats={stats[t.id] ?? { current: null, mean: null, jitter: null, lossPct: 0 }}
          />
        ))}
      </div>
    </PageContainer>
  );
}

function TargetCard({
  target,
  series,
  stats
}: {
  target: LatencyTargetMeta;
  series: TargetSeries;
  stats: Stats;
}) {
  const health = rttHealth(stats.current, stats.lossPct);
  const dotColor =
    health === 'good'
      ? '#50e3c2'
      : health === 'ok'
        ? '#f1c277'
        : '#c95757';
  const headline = stats.current === null ? '—' : Math.round(stats.current);
  // Chart Y max: float between 80ms and the current observed peak so a
  // sudden 500ms spike still fits but normal 20-40ms readings don't sit
  // squashed at the bottom.
  const peak = Math.max(80, ...series.samples.filter((v): v is number => v !== null));
  const chartMax = Math.ceil(peak / 20) * 20;
  // Replace nulls with 0 so the line doesn't disappear; rendered loss
  // moments dip to baseline — visually distinct from a real low RTT
  // because the dot's loss% indicator is shown alongside.
  const chartValues = series.samples.map((v) => v ?? 0);

  return (
    <div className="vlm-soft-card relative overflow-hidden rounded-xl border border-border-subtle p-4">
      <div className="mb-3 flex items-baseline justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="truncate font-display text-[13.5px] font-semibold tracking-tight text-text-primary">
            {target.label}
          </div>
          {target.region && (
            <div className="font-mono text-[9.5px] uppercase tracking-[0.18em] text-text-muted">
              {target.region}
            </div>
          )}
        </div>
        <span
          aria-hidden
          className="h-2 w-2 shrink-0 rounded-full"
          style={{ backgroundColor: dotColor, boxShadow: `0 0 8px ${dotColor}80` }}
        />
      </div>

      <div className="mb-1 flex items-baseline gap-1.5">
        <span
          className="font-display text-[28px] font-semibold tabular-nums leading-none text-text-primary"
          style={{
            color: stats.current === null ? 'var(--color-text-muted)' : undefined
          }}
        >
          {headline}
        </span>
        <span className="font-mono text-[10px] uppercase tracking-[0.18em] text-text-muted">
          ms
        </span>
      </div>

      <div className="mb-3 grid grid-cols-3 gap-2 font-mono text-[9.5px] uppercase tracking-[0.14em]">
        <Stat label="ort." value={stats.mean !== null ? `${Math.round(stats.mean)}` : '—'} />
        <Stat label="jitter" value={stats.jitter !== null ? `±${stats.jitter.toFixed(1)}` : '—'} />
        <Stat
          label="kayıp"
          value={`${stats.lossPct.toFixed(0)}%`}
          warn={stats.lossPct > 10}
        />
      </div>

      <LineChart values={chartValues} max={chartMax} height={64} subtle animateMs={400} />
    </div>
  );
}

function Stat({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  return (
    <div>
      <div className="text-text-muted">{label}</div>
      <div
        className="mt-0.5 tabular-nums"
        style={{ color: warn ? '#f1c277' : 'var(--color-text-secondary)' }}
      >
        {value}
      </div>
    </div>
  );
}
