import { useMemo, useState } from 'react';
import { Trash2, FolderOpen, RefreshCw, Loader2 } from 'lucide-react';
import type { ComponentType, SVGProps } from 'react';
import { toast } from 'sonner';
import { PageContainer } from '@renderer/components/PageContainer';
import { PageHeader } from '@renderer/components/PageHeader';
import { Button } from '@renderer/components/ui/Button';
import { MarginRail } from '@renderer/components/almanac/MarginRail';
import { IndexNumeral } from '@renderer/components/almanac/IndexNumeral';
import { WeightBar } from '@renderer/components/almanac/WeightBar';
import { FootnoteRail } from '@renderer/components/almanac/FootnoteRail';

interface CleanupAction {
  id: string;
  label: string;
  description: string;
  icon: ComponentType<SVGProps<SVGSVGElement>>;
  /** Rough estimate of typical recoverable bytes — used to size the WeightBar.
   *  Real numbers come back from `window.api.cleanup.run`. */
  estimateBytes: number;
}

const actions: CleanupAction[] = [
  { id: 'temp', label: 'Geçici dosyalar (%TEMP%)', description: 'Kullanıcı geçici klasörü', icon: Trash2, estimateBytes: 1.2 * 1024 ** 3 },
  { id: 'win-temp', label: 'Windows geçici klasörü', description: 'C:\\Windows\\Temp', icon: Trash2, estimateBytes: 0.6 * 1024 ** 3 },
  { id: 'prefetch', label: 'Prefetch', description: 'C:\\Windows\\Prefetch', icon: Trash2, estimateBytes: 0.05 * 1024 ** 3 },
  { id: 'wu-cache', label: 'Windows Update önbelleği', description: 'SoftwareDistribution\\Download', icon: Trash2, estimateBytes: 2.0 * 1024 ** 3 },
  { id: 'browser', label: 'Tarayıcı önbellekleri', description: 'Chrome, Edge, Firefox', icon: Trash2, estimateBytes: 1.5 * 1024 ** 3 },
  { id: 'recycle', label: 'Geri dönüşüm kutusu', description: 'Tüm sürücüler', icon: Trash2, estimateBytes: 0.4 * 1024 ** 3 },
  { id: 'dns', label: 'DNS önbelleği', description: 'ipconfig /flushdns', icon: RefreshCw, estimateBytes: 0 },
  { id: 'standby', label: 'Bellek bekleme listesi', description: 'Standby memory release', icon: RefreshCw, estimateBytes: 0 }
];

const MAX_WEIGHT = Math.max(...actions.map((a) => a.estimateBytes), 1);

function formatBytes(b: number): string {
  if (b <= 0) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log10(b) / 3));
  const v = b / 10 ** (i * 3);
  return `${v >= 100 ? v.toFixed(0) : v.toFixed(1)} ${units[i]}`;
}

export function CleanupPage() {
  const [busy, setBusy] = useState<string | null>(null);
  const [selected, setSelected] = useState<Record<string, boolean>>(
    Object.fromEntries(actions.map((a) => [a.id, true]))
  );

  const selectedCount = useMemo(
    () => actions.filter((a) => selected[a.id]).length,
    [selected]
  );
  const selectedBytes = useMemo(
    () =>
      actions
        .filter((a) => selected[a.id])
        .reduce((acc, a) => acc + a.estimateBytes, 0),
    [selected]
  );

  const run = async (id: string) => {
    setBusy(id);
    try {
      const result = await window.api.cleanup.run(id);
      if (result.ok) {
        toast.success(
          `${id}: temizlendi${result.message ? ` · ${result.message}` : ''}`
        );
      } else {
        toast.error(`${id}: ${result.message ?? 'başarısız'}`);
      }
    } catch (e) {
      toast.error(`${id}: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(null);
    }
  };

  const runSelected = async () => {
    const ids = actions.filter((a) => selected[a.id]).map((a) => a.id);
    let totalBytes = 0;
    for (const id of ids) {
      setBusy(id);
      try {
        const r = await window.api.cleanup.run(id);
        if (r.ok && typeof r.bytesFreed === 'number') totalBytes += r.bytesFreed;
      } catch {
        /* ignore */
      }
    }
    setBusy(null);
    const gb = totalBytes / 1024 ** 3;
    toast.success(
      `Temizlik tamamlandı · ${
        gb >= 1
          ? `${gb.toFixed(2)} GB`
          : `${(totalBytes / 1024 ** 2).toFixed(0)} MB`
      } boşaltıldı`
    );
  };

  const toggleAll = (next: boolean) => {
    setSelected(Object.fromEntries(actions.map((a) => [a.id, next])));
  };
  const allSelected = selectedCount === actions.length;

  return (
    <PageContainer
      rail={
        <MarginRail
          chapter={4}
          label="Temizlik"
          notes={[
            `${actions.length} ENTRY`,
            `${selectedCount} ON LIST`,
            `~ ${formatBytes(selectedBytes).toUpperCase()}`
          ]}
        />
      }
    >
      <PageHeader
        eyebrow="Temizlik"
        title="alan."
        titleAccent="Geri kazanılan"
        subtitle="Geçici dosyalar, önbellek katmanları, indirilenler birikintisi — tek seferlik, geri alınabilir komutlarla."
        actions={
          <>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => toggleAll(!allSelected)}
              disabled={busy !== null}
            >
              {allSelected ? 'Hepsini kaldır' : 'Hepsini seç'}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => window.api.system.openLogFolder()}
            >
              <FolderOpen className="h-3.5 w-3.5" />
              Loglar
            </Button>
          </>
        }
      />

      <div className="vlm-spread-in vlm-spread-in-2">
        <div
          className="overflow-hidden rounded-2xl border"
          style={{
            borderColor: 'var(--border-subtle)',
            background:
              'linear-gradient(180deg, rgba(26, 26, 26, 0.4) 0%, rgba(16, 16, 16, 1) 100%)'
          }}
        >
          {actions.map((a, idx) => {
            const Icon = a.icon;
            const isChecked = !!selected[a.id];
            const isBusy = busy === a.id;
            return (
              <div
                key={a.id}
                className="group relative grid grid-cols-[44px_28px_minmax(0,1fr)_auto_auto] items-center gap-4 px-5 py-4 transition-colors duration-200 hover:bg-[rgba(255, 255, 255, 0.04)]"
                style={{
                  borderTop: idx === 0 ? 'none' : '1px solid var(--border-subtle)'
                }}
              >
                {/* Index */}
                <div className="self-start pt-0.5 transition-transform duration-200 group-hover:scale-[1.06]">
                  <IndexNumeral value={idx + 1} size="sm" />
                </div>

                {/* Checkbox + icon vertically stacked for compact column */}
                <div className="flex flex-col items-center gap-1.5 pt-0.5">
                  <input
                    type="checkbox"
                    checked={isChecked}
                    onChange={(e) =>
                      setSelected({ ...selected, [a.id]: e.target.checked })
                    }
                    className="h-3.5 w-3.5 accent-[var(--accent)]"
                  />
                  <Icon className="h-3 w-3 text-text-muted" />
                </div>

                {/* Body */}
                <div className="min-w-0">
                  <div className="font-display text-[14.5px] font-semibold tracking-[-0.005em] text-text-primary">
                    {a.label}
                  </div>
                  <div className="mt-0.5 font-mono text-[10.5px] uppercase tracking-[0.12em] text-text-tertiary">
                    {a.description}
                  </div>
                </div>

                {/* Weight */}
                <div className="hidden md:block">
                  {a.estimateBytes > 0 ? (
                    <WeightBar bytes={a.estimateBytes} maxBytes={MAX_WEIGHT} />
                  ) : (
                    <span className="vlm-marginalia">eylem</span>
                  )}
                </div>

                {/* Run button */}
                <button
                  type="button"
                  onClick={() => run(a.id)}
                  disabled={busy !== null}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border-default bg-bg-elevated px-3 font-mono text-[10.5px] font-bold uppercase tracking-[0.18em] text-text-secondary hover:border-border-strong hover:text-text-primary disabled:opacity-50"
                >
                  {isBusy ? (
                    <>
                      <Loader2 className="h-3 w-3 animate-spin text-accent-soft" />
                      İşleniyor
                    </>
                  ) : (
                    'Çalıştır'
                  )}
                </button>
              </div>
            );
          })}
        </div>
      </div>

      <FootnoteRail
        open={selectedCount > 0}
        summary={
          <span className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="font-display text-[14px] font-semibold text-text-primary">
              {selectedCount} kalem seçildi
            </span>
            <span className="font-mono text-[10.5px] uppercase tracking-[0.18em] text-text-tertiary">
              ~ {formatBytes(selectedBytes)} tahmini
            </span>
          </span>
        }
        actions={
          <Button
            variant="primary"
            size="md"
            onClick={runSelected}
            disabled={busy !== null}
          >
            {busy !== null && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Seçilenleri çalıştır
          </Button>
        }
      />
    </PageContainer>
  );
}
