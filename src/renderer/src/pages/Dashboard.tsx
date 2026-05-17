import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Zap,
  HardDrive,
  ShieldCheck,
  Wrench,
  Layers,
  Trash2,
  ArrowUpRight,
  Cpu,
  MemoryStick
} from 'lucide-react';
import { toast } from 'sonner';
import { PageContainer } from '@renderer/components/PageContainer';
import { LineChart } from '@renderer/components/LineChart';
import { BenchmarkPanel } from '@renderer/components/BenchmarkPanel';
import { Button } from '@renderer/components/ui/Button';
import {
  BulkActionDialog,
  type BulkItem
} from '@renderer/components/BulkActionDialog';
import { MarginRail } from '@renderer/components/almanac/MarginRail';
import { IndexNumeral } from '@renderer/components/almanac/IndexNumeral';
import { NumberedStat } from '@renderer/components/almanac/NumberedStat';
import { ImprovementsPanel } from '@renderer/components/dashboard/ImprovementsPanel';
import { cn } from '@renderer/lib/cn';
import { useTweaks } from '@renderer/stores/tweaks';
import type { SystemInfo, SystemUsage } from '@shared/types';

const MAX_SAMPLES = 60;

function formatUptime(seconds: number): string {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d >= 1) return `${d} gün ${h} sa`;
  if (h >= 1) return `${h} sa ${m} dk`;
  return `${m} dk`;
}

function shortCpu(s: string): string {
  return s.replace(/\s*(\d+)-Core Processor.*$/, '').trim() || s;
}

type Tab = 'cpu' | 'mem';

export function Dashboard() {
  const [info, setInfo] = useState<SystemInfo | null>(null);
  const [usage, setUsage] = useState<SystemUsage | null>(null);
  const [cpuSeries, setCpuSeries] = useState<number[]>([]);
  const [memSeries, setMemSeries] = useState<number[]>([]);
  const [tab, setTab] = useState<Tab>('cpu');
  const [openQuick, setOpenQuick] = useState(false);
  const { loaded, load, byId, setApplied, riskCounts, recent } = useTweaks();
  const tickRef = useRef<number | null>(null);

  useEffect(() => {
    window.api.system.getInfo().then(setInfo).catch(() => undefined);
    if (!loaded) load();

    let active = true;
    const tick = async () => {
      try {
        const u = await window.api.system.getUsage();
        if (!active) return;
        setUsage(u);
        setCpuSeries((s) => [...s, u.cpuPercent].slice(-MAX_SAMPLES));
        setMemSeries((s) => [...s, u.memPercent].slice(-MAX_SAMPLES));
      } catch {
        /* ignore */
      }
    };
    void tick();
    tickRef.current = window.setInterval(tick, 800);
    return () => {
      active = false;
      if (tickRef.current !== null) window.clearInterval(tickRef.current);
    };
  }, [loaded, load]);

  const safeItems = useMemo<BulkItem[]>(
    () =>
      Object.values(byId)
        .filter((t) => t.risk === 'safe' && t.available && !t.applied)
        .map((t) => ({ id: t.id, name: t.name })),
    [byId]
  );
  const safeIds = useMemo(() => safeItems.map((i) => i.id), [safeItems]);

  const appliedTotal = useMemo(
    () => Object.values(byId).filter((t) => t.applied).length,
    [byId]
  );
  const tweakTotal = Object.keys(byId).length;

  const runQuickItem = async (
    item: BulkItem
  ): Promise<{ ok: boolean; error?: string }> => {
    try {
      const r = await window.api.tweaks.apply(item.id);
      if (r.ok) {
        setApplied(item.id, true);
        return { ok: true };
      }
      return { ok: false, error: r.message };
    } catch (e) {
      return {
        ok: false,
        error: e instanceof Error ? e.message : String(e)
      };
    }
  };

  const series = tab === 'cpu' ? cpuSeries : memSeries;
  const currentValue =
    tab === 'cpu'
      ? Math.round(usage?.cpuPercent ?? 0)
      : Math.round(usage?.memPercent ?? 0);

  return (
    <PageContainer
      rail={
        <MarginRail
          chapter={0}
          label="Kapak"
          notes={[
            `${appliedTotal}/${tweakTotal} TWEAK`,
            info ? `${formatUptime(info.uptimeSeconds).toUpperCase()}` : 'BOOTING'
          ]}
        />
      }
    >
      {/* === Hero — single column, balanced; CTA inline below subtitle ====== */}
      <header className="vlm-spread-in vlm-spread-in-1 mb-12 flex flex-col gap-4">
        <div
          className="flex items-center gap-2.5 text-[10.5px] font-semibold uppercase"
          style={{
            fontFamily: 'var(--font-mono)',
            letterSpacing: '0.32em',
            color: 'var(--gold-soft)'
          }}
        >
          <span aria-hidden className="vlm-rule" />
          Hoş geldin
        </div>
        <h1 className="font-display text-[36px] font-semibold leading-[1.1] tracking-[-0.022em] text-text-primary sm:text-[42px]">
          <span className="vlm-dropcap">B</span>
          <span>ugünün </span>
          <span className="aurora-text">Vellum&apos;u</span>.
        </h1>
        <p className="max-w-xl text-[14px] leading-[1.65] text-text-secondary">
          Sistem nabzı, son hareketler ve önerilen mastering komutları — tek bakışta.
        </p>
        <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-2">
          <Button
            variant="primary"
            size="md"
            onClick={() => setOpenQuick(true)}
            disabled={!loaded || safeIds.length === 0}
          >
            <Zap className="h-4 w-4" />
            Hızlı optimize
            <span className="ml-1 rounded-md bg-white/15 px-1.5 py-0.5 text-[11px] font-semibold">
              {safeIds.length}
            </span>
          </Button>
          {info && (
            <span className="font-mono text-[10.5px] uppercase tracking-[0.18em] text-text-muted">
              {shortCpu(info.cpuModel)} · {info.windowsVersion.replace(/Microsoft\s+/, '')}
            </span>
          )}
        </div>
      </header>

      {/* === Numbered stat row ============================================== */}
      <section className="vlm-spread-in vlm-spread-in-2 mb-10">
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          <NumberedStat
            index={1}
            label="Aktif Tweak"
            value={`${appliedTotal}`}
            unit={`/ ${tweakTotal}`}
            icon={<Layers className="h-3 w-3" />}
          />
          <NumberedStat
            index={2}
            label="Bellek"
            value={`${usage?.memUsedGb ?? '—'}`}
            unit={`GB / ${info?.totalMemoryGb ?? '—'}`}
            icon={<MemoryStick className="h-3 w-3" />}
          />
          <NumberedStat
            index={3}
            label="Süre"
            value={info ? (formatUptime(info.uptimeSeconds).split(' ')[0] ?? '—') : '—'}
            unit={info ? formatUptime(info.uptimeSeconds).split(' ').slice(1).join(' ') : ''}
            icon={<HardDrive className="h-3 w-3" />}
          />
          <NumberedStat
            index={4}
            label="Yetki"
            value={info?.isAdministrator ? 'Yönetici' : 'Standart'}
            unit={info?.isAdministrator ? '' : 'sınırlı'}
            icon={<ShieldCheck className="h-3 w-3" />}
            accent={!info?.isAdministrator}
          />
        </div>
      </section>

      {/* === Improvements (analyzer) ====================================== */}
      <section className="vlm-spread-in vlm-spread-in-3 mb-12">
        <SectionEyebrow index={3} label="İyileştirme önerileri" />
        <div className="mt-3">
          <ImprovementsPanel />
        </div>
      </section>

      {/* === Spread — 5/12 brief + 7/12 chart ================================ */}
      <section className="vlm-spread-in vlm-spread-in-4 mb-12 grid grid-cols-12 gap-6">
        {/* Brief column */}
        <div className="col-span-12 lg:col-span-5">
          <SectionEyebrow index={4} label="Bugün" />
          <div className="vlm-soft-card mt-3 flex flex-col px-5 py-2">
            <BriefRow
              label="Aktif Tweak"
              value={`${appliedTotal} kayıt`}
              tone={appliedTotal > 0 ? 'good' : 'idle'}
            />
            <BriefRow
              label="Hızlı optimize"
              value={`${safeIds.length} öneri bekliyor`}
              tone={safeIds.length > 0 ? 'attention' : 'good'}
            />
            <BriefRow
              label="Yönetici yetkisi"
              value={info?.isAdministrator ? 'Aktif' : 'Yok'}
              tone={info?.isAdministrator ? 'good' : 'attention'}
            />
            <BriefRow
              label="Açılış"
              value={info ? formatUptime(info.uptimeSeconds) : '—'}
              tone="idle"
              last
            />
          </div>
        </div>

        {/* Chart column */}
        <div className="col-span-12 lg:col-span-7">
          <SectionEyebrow index={5} label="Canlı kullanım" />
          <div className="vlm-soft-card mt-3 px-5 py-4">
            {/* Header row — value + tabs inline */}
            <div className="mb-2 flex items-center justify-between">
              <div className="flex items-baseline gap-1.5">
                <span className="font-display text-[22px] font-semibold tracking-[-0.015em] text-text-primary">
                  %{currentValue}
                </span>
                <span className="font-mono text-[10px] uppercase tracking-[0.18em] text-text-tertiary">
                  {tab === 'cpu' ? 'işlemci' : 'bellek'}
                </span>
              </div>
              <div
                className="flex h-7 overflow-hidden rounded-full border"
                style={{
                  borderColor: 'var(--border-subtle)',
                  background: 'rgba(16, 16, 16, 0.6)'
                }}
              >
                <ChartTab
                  active={tab === 'cpu'}
                  onClick={() => setTab('cpu')}
                  icon={<Cpu className="h-3 w-3" />}
                >
                  CPU
                </ChartTab>
                <ChartTab
                  active={tab === 'mem'}
                  onClick={() => setTab('mem')}
                  icon={<MemoryStick className="h-3 w-3" />}
                >
                  RAM
                </ChartTab>
              </div>
            </div>
            <LineChart values={series} height={120} subtle />
          </div>
        </div>
      </section>

      {/* === Quickstart slabs ================================================ */}
      <section className="vlm-spread-in vlm-spread-in-5 mb-12">
        <SectionEyebrow index={6} label="Hızlı geçişler" />
        <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
          <QuickStep
            n={1}
            done={false}
            to="/cleanup"
            icon={<Trash2 className="h-3.5 w-3.5" />}
            title="Sistemi temizle"
            desc="Geçici dosya, önbellek, çöp kutusu"
          />
          <QuickStep
            n={2}
            done={appliedTotal > 0}
            to="/network"
            icon={<Zap className="h-3.5 w-3.5" />}
            title="Hızlı optimize"
            desc="Sadece güvenli tweak'ler"
          />
          <QuickStep
            n={3}
            done={false}
            to="/services"
            icon={<Layers className="h-3.5 w-3.5" />}
            title="Servis preset'i"
            desc="Gereksiz Windows servisleri"
          />
          <QuickStep
            n={4}
            done={false}
            to="/startup"
            icon={<Wrench className="h-3.5 w-3.5" />}
            title="Başlangıç"
            desc="Açılış uygulamalarını gözden geçir"
          />
        </div>
      </section>

      {/* === Benchmark panel ================================================= */}
      <section className="vlm-spread-in vlm-spread-in-6 mb-12">
        <BenchmarkPanel />
      </section>

      {/* === Recent log ====================================================== */}
      {recent.length > 0 && (
        <section className="vlm-spread-in vlm-spread-in-7 mb-6">
          <SectionEyebrow index={7} label="Son log" />
          <div className="vlm-soft-card mt-4 overflow-hidden">
            {recent.map((r, idx) => (
              <div
                key={`${r.id}-${r.ts}`}
                className="grid grid-cols-[80px_minmax(0,1fr)_auto] items-center gap-4 px-5 py-3 text-[12.5px]"
                style={{ borderTop: idx === 0 ? 'none' : '1px solid var(--border-subtle)' }}
              >
                <span className="font-mono text-[10.5px] uppercase tracking-[0.16em] text-text-tertiary">
                  {new Date(r.ts).toLocaleTimeString('tr-TR', {
                    hour: '2-digit',
                    minute: '2-digit'
                  })}
                </span>
                <div className="min-w-0">
                  <span className="text-text-primary">{r.name}</span>
                  <span className="ml-2 font-mono text-[10.5px] text-text-muted">{r.id}</span>
                </div>
                <span
                  className="inline-flex h-1.5 w-1.5 rounded-full"
                  style={{
                    background: r.ok ? 'var(--success)' : 'var(--danger)',
                    boxShadow: r.ok
                      ? '0 0 6px rgba(110,166,113,0.5)'
                      : '0 0 6px rgba(201,87,87,0.5)'
                  }}
                />
              </div>
            ))}
          </div>
        </section>
      )}

      <BulkActionDialog
        open={openQuick}
        onOpenChange={setOpenQuick}
        title="Hızlı optimize"
        description={`${safeItems.length} adet 'güvenli' seviyesindeki tweak uygulanacak. Diğer risk seviyelerine dokunulmaz.`}
        riskSummary={riskCounts(safeIds)}
        items={safeItems}
        runItem={runQuickItem}
        confirmLabel="Uygula"
        restorePointName="Vellum Quick Optimize"
      />
    </PageContainer>
  );
}

/* ─── Internals ─────────────────────────────────────────────────────────── */

function SectionEyebrow({ index, label }: { index: number; label: string }) {
  return (
    <div className="flex items-center gap-2.5">
      <IndexNumeral value={index} size="xs" />
      <span
        className="font-mono text-[9.5px] font-semibold uppercase tracking-[0.28em]"
        style={{ color: 'var(--text-tertiary)' }}
      >
        {label}
      </span>
      <span aria-hidden className="vlm-rule-mauve vlm-rule" style={{ width: 56 }} />
    </div>
  );
}

function BriefRow({
  label,
  value,
  tone,
  last
}: {
  label: string;
  value: string;
  tone: 'good' | 'attention' | 'idle';
  last?: boolean;
}) {
  const dotColor =
    tone === 'good'
      ? 'rgba(110,166,113,0.85)'
      : tone === 'attention'
        ? 'rgba(212,160,91,0.85)'
        : 'rgba(255, 255, 255, 0.5)';
  return (
    <div
      className="flex items-center justify-between py-3"
      style={{ borderBottom: last ? 'none' : '1px solid var(--border-subtle)' }}
    >
      <div className="flex items-center gap-3">
        <span
          aria-hidden
          className="h-1.5 w-1.5 rounded-full"
          style={{ background: dotColor, boxShadow: `0 0 5px ${dotColor}` }}
        />
        <span className="font-mono text-[10px] uppercase tracking-[0.2em] text-text-tertiary">
          {label}
        </span>
      </div>
      <span className="text-[12.5px] text-text-primary">{value}</span>
    </div>
  );
}

function ChartTab({
  active,
  onClick,
  icon,
  children
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      className={cn(
        'flex h-7 items-center gap-1.5 px-3 font-mono text-[10px] font-bold uppercase tracking-[0.18em] transition-colors',
        active
          ? 'text-text-primary'
          : 'text-text-tertiary hover:text-text-secondary'
      )}
      style={
        active
          ? {
              background:
                'linear-gradient(135deg, rgba(255, 255, 255, 0.28), rgba(255, 255, 255, 0.22))'
            }
          : undefined
      }
    >
      {icon}
      {children}
    </button>
  );
}

function QuickStep({
  n,
  done,
  to,
  icon,
  title,
  desc
}: {
  n: number;
  done: boolean;
  to: string;
  icon: React.ReactNode;
  title: string;
  desc: string;
}) {
  return (
    <Link
      to={to}
      className="vlm-soft-card aurora-card-interactive group relative flex flex-col gap-2 overflow-hidden p-4"
    >
      <div className="flex items-center justify-between">
        <div className="transition-transform duration-200 group-hover:scale-[1.06]">
          <IndexNumeral value={n} size="sm" />
        </div>
        <span
          className="grid h-7 w-7 place-items-center rounded-lg"
          style={{
            background: done
              ? 'linear-gradient(135deg, rgba(110,166,113,0.18), rgba(255, 255, 255, 0.12))'
              : 'rgba(255, 255, 255, 0.06)',
            border: done
              ? '1px solid rgba(110,166,113,0.35)'
              : '1px solid var(--border-subtle)',
            color: done ? 'var(--success)' : 'var(--accent-soft)'
          }}
        >
          {icon}
        </span>
      </div>
      <div className="mt-1 font-display text-[14px] font-semibold tracking-tight text-text-primary">
        {title}
      </div>
      <div className="text-[11.5px] leading-relaxed text-text-secondary">{desc}</div>
      <ArrowUpRight className="absolute bottom-3 right-3 h-3.5 w-3.5 text-text-muted transition-all duration-200 group-hover:translate-x-0.5 group-hover:translate-y-[-2px] group-hover:text-text-secondary" />
    </Link>
  );
}
