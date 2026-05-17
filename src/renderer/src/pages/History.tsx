import { useEffect, useState, useMemo } from 'react';
import { History as HistoryIcon, Trash2, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import type { BoostExitReason, BoostHistoryEntryRO } from '@shared/types';
import { PageContainer } from '@renderer/components/PageContainer';
import { PageHeader } from '@renderer/components/PageHeader';
import { Button } from '@renderer/components/ui/Button';
import { ConfirmDialog } from '@renderer/components/ConfirmDialog';
import { MarginRail } from '@renderer/components/almanac/MarginRail';

const EXIT_LABEL: Record<BoostExitReason, string> = {
  'in-flight': 'devam ediyor',
  normal: 'normal',
  'no-revert': 'kalıcı',
  'launcher-timeout': 'launcher zaman aşımı',
  'hard-ceiling': '20 dk üst sınır',
  'launch-failed': 'başlatılamadı',
  cancelled: 'iptal',
  error: 'hata'
};

const EXIT_TONE: Record<BoostExitReason, { color: string; bg: string }> = {
  'in-flight':       { color: 'var(--text-secondary)', bg: 'rgba(255,255,255,0.06)' },
  normal:            { color: 'var(--success)',        bg: 'rgba(80,227,194,0.10)' },
  'no-revert':       { color: 'var(--text-secondary)', bg: 'rgba(255,255,255,0.06)' },
  'launcher-timeout':{ color: 'var(--warning)',        bg: 'rgba(245,166,35,0.08)' },
  'hard-ceiling':    { color: 'var(--warning)',        bg: 'rgba(245,166,35,0.08)' },
  'launch-failed':   { color: 'var(--danger)',         bg: 'rgba(238,0,0,0.08)' },
  cancelled:         { color: 'var(--text-secondary)', bg: 'rgba(255,255,255,0.06)' },
  error:             { color: 'var(--danger)',         bg: 'rgba(238,0,0,0.08)' }
};

function formatDuration(start: number, end: number | null): string {
  const ms = (end ?? Date.now()) - start;
  if (ms < 1_000) return `${ms}ms`;
  const sec = Math.floor(ms / 1_000);
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  const remSec = sec % 60;
  if (min < 60) return `${min}m ${remSec}s`;
  const hr = Math.floor(min / 60);
  return `${hr}s ${min % 60}m`;
}

function formatTimestamp(ts: number): string {
  const d = new Date(ts);
  const today = new Date();
  const sameDay =
    d.getFullYear() === today.getFullYear() &&
    d.getMonth() === today.getMonth() &&
    d.getDate() === today.getDate();
  const time = d.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
  if (sameDay) return `Bugün ${time}`;
  const dayLabel = d.toLocaleDateString('tr-TR', {
    day: '2-digit',
    month: 'short'
  });
  return `${dayLabel} ${time}`;
}

export function HistoryPage() {
  const [entries, setEntries] = useState<BoostHistoryEntryRO[] | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  const refresh = async (): Promise<void> => {
    try {
      const list = await window.api.history.list();
      setEntries(list);
    } catch {
      setEntries([]);
    }
  };

  useEffect(() => {
    void refresh();
    // Poll every 5s while the page is mounted — covers in-flight rows
    // and any new boosts that fire elsewhere in the app.
    const id = setInterval(refresh, 5_000);
    return () => clearInterval(id);
  }, []);

  const stats = useMemo(() => {
    if (!entries) return null;
    const total = entries.length;
    const totalTweaks = entries.reduce(
      (n, e) => n + e.appliedTweakIds.length,
      0
    );
    const totalDuration = entries
      .filter((e) => e.endedAt)
      .reduce((n, e) => n + ((e.endedAt as number) - e.startedAt), 0);
    return { total, totalTweaks, totalDuration };
  }, [entries]);

  const onClear = async (): Promise<void> => {
    try {
      await window.api.history.clear();
      setEntries([]);
      toast.success('Geçmiş silindi.');
    } catch (e) {
      toast.error(`Silinemedi: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  return (
    <PageContainer
      rail={
        <MarginRail
          chapter={6}
          label="Geçmiş"
          notes={[
            stats ? `${stats.total} oturum` : '—',
            stats ? `${stats.totalTweaks} tweak` : '—',
            stats ? formatDuration(0, stats.totalDuration) : '—'
          ]}
        />
      }
    >
      <PageHeader
        eyebrow="Geçmiş"
        title="oturum kaydı."
        titleAccent="Boost & Play"
        subtitle="Vellum'un her Boost & Play oturumunda ne yaptığının kaydı: hangi oyun, hangi tweak'ler, ne kadar sürdü, nasıl bitti. Son 50 oturum saklanır."
      />

      {entries && entries.length === 0 && (
        <div className="vlm-soft-card mt-8 flex flex-col items-center justify-center rounded-2xl border border-border-subtle py-20 text-center">
          <HistoryIcon className="h-8 w-8 text-text-muted" />
          <div className="mt-4 font-display text-[18px] font-semibold tracking-tight text-text-primary">
            Henüz Boost & Play oturumu yok.
          </div>
          <p className="mt-2 max-w-md text-[13px] text-text-secondary">
            Oyun sayfasından bir oyunu boost et — burada timeline olarak gözükecek.
          </p>
        </div>
      )}

      {entries && entries.length > 0 && (
        <>
          <div className="mb-6 flex items-center justify-between">
            <div className="font-mono text-[10.5px] uppercase tracking-[0.18em] text-text-muted">
              {entries.length} oturum
            </div>
            <Button variant="ghost" size="sm" onClick={() => setConfirmClear(true)}>
              <Trash2 className="h-3.5 w-3.5" />
              Geçmişi temizle
            </Button>
          </div>

          <ol className="relative grid grid-cols-[16px_1fr] gap-x-5 gap-y-4">
            <span
              aria-hidden
              className="absolute left-[7px] top-3 h-[calc(100%-2rem)] w-px"
              style={{
                background:
                  'linear-gradient(180deg, rgba(255,255,255,0.32) 0%, rgba(255,255,255,0.05) 80%, transparent 100%)'
              }}
            />
            {entries.map((entry, i) => (
              <Entry key={entry.id} entry={entry} isLatest={i === 0} />
            ))}
          </ol>
        </>
      )}

      <ConfirmDialog
        open={confirmClear}
        onOpenChange={setConfirmClear}
        title="Boost geçmişini temizle?"
        description="Tüm oturum kayıtları silinir. Aktif tweak'ler etkilenmez. Geri alınamaz."
        confirmLabel="Temizle"
        destructive
        onConfirm={onClear}
      />
    </PageContainer>
  );
}

function Entry({
  entry,
  isLatest
}: {
  entry: BoostHistoryEntryRO;
  isLatest: boolean;
}) {
  const tone = EXIT_TONE[entry.exitReason];
  const inFlight = entry.exitReason === 'in-flight';
  return (
    <li className="contents">
      {/* Rail dot */}
      <div className="relative">
        <span
          aria-hidden
          className="absolute left-0 top-1.5 h-[14px] w-[14px] rounded-full"
          style={{
            background: isLatest
              ? 'linear-gradient(135deg, #ffffff, #d4d4d4)'
              : 'var(--bg-elevated)',
            border: isLatest
              ? '2px solid rgba(255,255,255,0.55)'
              : '2px solid var(--border-default)',
            boxShadow: isLatest
              ? '0 0 0 4px rgba(255,255,255,0.06), 0 0 14px rgba(255,255,255,0.4)'
              : 'none',
            animation: inFlight
              ? 'pulse-dot 2.4s cubic-bezier(0.22, 1, 0.36, 1) infinite'
              : undefined
          }}
        />
      </div>

      {/* Body card */}
      <article
        className="vlm-soft-card relative overflow-hidden rounded-xl border border-border-subtle p-4"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-baseline gap-2">
              <h3 className="truncate font-display text-[15px] font-semibold tracking-tight text-text-primary">
                {entry.gameName}
              </h3>
              <span className="font-mono text-[10.5px] uppercase tracking-[0.18em] text-text-muted">
                {formatTimestamp(entry.startedAt)}
              </span>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px] text-text-secondary">
              <span>
                <span className="font-display font-semibold text-text-primary">
                  {entry.appliedTweakIds.length}
                </span>{' '}
                tweak
              </span>
              <span aria-hidden className="h-3 w-px bg-border-default" />
              <span>{formatDuration(entry.startedAt, entry.endedAt)}</span>
              {entry.revertedCount > 0 && (
                <>
                  <span aria-hidden className="h-3 w-px bg-border-default" />
                  <span>
                    <span className="font-display font-semibold text-text-primary">
                      {entry.revertedCount}
                    </span>{' '}
                    geri al
                  </span>
                </>
              )}
            </div>
          </div>

          {/* Exit reason chip */}
          <span
            className="inline-flex h-6 items-center rounded-md border px-2 font-mono text-[9.5px] font-bold uppercase tracking-[0.16em]"
            style={{
              color: tone.color,
              borderColor: tone.color,
              background: tone.bg
            }}
          >
            {EXIT_LABEL[entry.exitReason]}
          </span>
        </div>

        {/* Flag chips — surface which optional features were on for this run */}
        {(entry.flags.trueStretch ||
          entry.flags.backgroundSuspend ||
          entry.flags.gpuOverrides ||
          entry.flags.sessionOnly) && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {entry.flags.sessionOnly && <FlagChip label="Seans" />}
            {entry.flags.trueStretch && <FlagChip label="True Stretch" />}
            {entry.flags.backgroundSuspend && <FlagChip label="Suspend" />}
            {entry.flags.gpuOverrides && <FlagChip label="GPU Override" />}
          </div>
        )}

        {entry.exitMessage && (
          <p className="mt-3 text-[11.5px] italic leading-[1.55] text-text-tertiary">
            {entry.exitMessage}
          </p>
        )}
      </article>
    </li>
  );
}

function FlagChip({ label }: { label: string }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-md border border-border-subtle bg-bg-elevated px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-[0.14em] text-text-tertiary">
      <Sparkles className="h-2.5 w-2.5" />
      {label}
    </span>
  );
}
