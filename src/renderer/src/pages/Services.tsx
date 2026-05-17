import { useEffect, useMemo, useState } from 'react';
import { Loader2, Search } from 'lucide-react';
import { toast } from 'sonner';
import { PageContainer } from '@renderer/components/PageContainer';
import { PageHeader } from '@renderer/components/PageHeader';
import { Button } from '@renderer/components/ui/Button';
import { MarginRail } from '@renderer/components/almanac/MarginRail';
import { IndexNumeral } from '@renderer/components/almanac/IndexNumeral';
import { cn } from '@renderer/lib/cn';
import type { ServiceInfo, ServiceStartType } from '@shared/types';

const START_TYPES: { value: ServiceStartType; label: string }[] = [
  { value: 'Disabled', label: 'Kapalı' },
  { value: 'Manual', label: 'Manuel' },
  { value: 'Automatic', label: 'Oto' }
];

const STATUS_META: Record<ServiceInfo['status'], { dot: string; color: string; label: string }> = {
  Running: { dot: 'rgba(110,166,113,0.85)', color: 'var(--success)', label: 'RUNNING' },
  Stopped: { dot: 'rgba(255, 255, 255, 0.45)', color: 'var(--text-tertiary)', label: 'STOPPED' },
  Paused: { dot: 'rgba(212,160,91,0.85)', color: 'var(--warning)', label: 'PAUSED' },
  Unknown: { dot: 'rgba(255, 255, 255, 0.3)', color: 'var(--text-muted)', label: 'UNKNOWN' }
};

export function ServicesPage() {
  const [services, setServices] = useState<ServiceInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [query, setQuery] = useState('');

  const load = async () => {
    setLoading(true);
    try {
      const list = await window.api.services.list();
      setServices(list);
    } catch (e) {
      toast.error(`Servisler yüklenemedi: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const setStart = async (svc: ServiceInfo, mode: ServiceStartType) => {
    setBusy(svc.name);
    try {
      const r = await window.api.services.setStartType(svc.name, mode);
      if (r.ok) {
        toast.success(`${svc.displayName}: ${mode}`);
        await load();
      } else {
        toast.error(`${svc.name}: ${r.message ?? 'başarısız'}`);
      }
    } finally {
      setBusy(null);
    }
  };

  const applyRecommended = async () => {
    setBusy('__bulk__');
    try {
      const r = await window.api.services.applyRecommended();
      if (r.ok) toast.success(r.message ?? 'Önerilen ayarlar uygulandı');
      else toast.error(r.message ?? 'Toplu uygulama başarısız');
      await load();
    } finally {
      setBusy(null);
    }
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return services;
    return services.filter(
      (s) =>
        s.displayName.toLowerCase().includes(q) ||
        s.name.toLowerCase().includes(q) ||
        s.note?.toLowerCase().includes(q)
    );
  }, [services, query]);

  const runningCount = useMemo(
    () => services.filter((s) => s.status === 'Running').length,
    [services]
  );

  return (
    <PageContainer
      rail={
        <MarginRail
          chapter={5}
          label="Servisler"
          notes={[
            `${services.length} CAST`,
            `${runningCount} ON STAGE`,
            query ? `${filtered.length} MATCH` : 'ALL VISIBLE'
          ]}
        />
      }
    >
      <PageHeader
        eyebrow="Servisler"
        title="açık kalsın."
        titleAccent="Sadece gerekenler"
        subtitle="Windows servislerinin başlangıç türünü düzenle. Değişikliklerden önce mevcut durum yedeklenir, geri alınabilir."
        actions={
          <Button variant="primary" onClick={applyRecommended} disabled={busy !== null}>
            {busy === '__bulk__' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Öneriyi uygula
          </Button>
        }
      />

      {/* Search + meta strip */}
      <div className="vlm-spread-in vlm-spread-in-2 mb-5 flex flex-wrap items-center gap-3">
        <div
          className="relative flex h-10 min-w-[260px] flex-1 items-center rounded-xl border px-3"
          style={{
            borderColor: 'var(--border-subtle)',
            background: 'rgba(16, 16, 16, 0.6)'
          }}
        >
          <Search className="h-3.5 w-3.5 text-text-muted" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Servis adı veya kodla ara…"
            className="ml-2 flex-1 bg-transparent text-[13px] text-text-primary outline-none placeholder:text-text-muted"
          />
        </div>
        <div className="font-mono text-[10.5px] uppercase tracking-[0.18em] text-text-tertiary">
          {filtered.length} kayıt
        </div>
      </div>

      {loading && (
        <div className="vlm-marginalia rounded-2xl border border-dashed border-border-subtle px-6 py-10 text-center">
          Servisler yükleniyor…
        </div>
      )}

      {!loading && filtered.length === 0 && (
        <div className="vlm-marginalia rounded-2xl border border-dashed border-border-subtle px-6 py-12 text-center">
          {query ? 'Aramaya uyan kayıt bulunamadı.' : 'Bu listede kayıt yok.'}
        </div>
      )}

      {!loading && filtered.length > 0 && (
        <div
          className="vlm-spread-in vlm-spread-in-3 overflow-hidden rounded-2xl border"
          style={{
            borderColor: 'var(--border-subtle)',
            background:
              'linear-gradient(180deg, rgba(26, 26, 26, 0.4) 0%, rgba(16, 16, 16, 1) 100%)'
          }}
        >
          {filtered.map((svc, idx) => {
            const status = STATUS_META[svc.status];
            const rowBusy = busy === svc.name;
            return (
              <div
                key={svc.name}
                className="group relative grid grid-cols-[44px_minmax(0,1fr)_auto] items-center gap-5 px-5 py-4 transition-colors duration-200 hover:bg-[rgba(255, 255, 255, 0.04)]"
                style={{
                  borderTop: idx === 0 ? 'none' : '1px solid var(--border-subtle)'
                }}
              >
                <div className="self-start pt-0.5 transition-transform duration-200 group-hover:scale-[1.06]">
                  <IndexNumeral value={idx + 1} size="sm" />
                </div>

                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-display text-[14.5px] font-semibold tracking-[-0.005em] text-text-primary">
                      {svc.displayName}
                    </h3>
                    <span
                      className="inline-flex items-center gap-1.5 font-mono text-[9.5px] font-bold uppercase tracking-[0.2em]"
                      style={{ color: status.color }}
                    >
                      <span
                        aria-hidden
                        className="h-1.5 w-1.5 rounded-full"
                        style={{
                          background: status.dot,
                          boxShadow: `0 0 6px ${status.dot}`
                        }}
                      />
                      {status.label}
                    </span>
                  </div>
                  <div className="mt-0.5 font-mono text-[10.5px] uppercase tracking-[0.12em] text-text-tertiary">
                    {svc.name}
                  </div>
                  {svc.note && (
                    <div className="mt-1.5 text-[11.5px] italic leading-[1.5] text-text-secondary">
                      {svc.note}
                    </div>
                  )}
                </div>

                {/* Piano-key segmented control */}
                <div
                  className="flex h-9 overflow-hidden rounded-xl border"
                  style={{
                    borderColor: 'var(--border-subtle)',
                    background: 'rgba(16, 16, 16, 0.7)'
                  }}
                >
                  {START_TYPES.map((t, i) => {
                    const active = svc.startType === t.value;
                    return (
                      <button
                        key={t.value}
                        type="button"
                        onClick={() => setStart(svc, t.value)}
                        disabled={busy !== null}
                        className={cn(
                          'group/btn relative px-3.5 font-mono text-[10.5px] font-bold uppercase tracking-[0.18em] transition-all duration-200 disabled:opacity-50',
                          i > 0 && 'border-l border-border-subtle',
                          active
                            ? 'text-white'
                            : 'text-text-tertiary hover:text-text-primary'
                        )}
                        style={
                          active
                            ? {
                                background:
                                  'linear-gradient(135deg, rgba(255, 255, 255, 0.55), rgba(255, 255, 255, 0.5))',
                                boxShadow:
                                  'inset 0 1px 0 rgba(255,255,255,0.12), 0 0 12px rgba(255, 255, 255, 0.25)'
                              }
                            : undefined
                        }
                      >
                        {rowBusy && active ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          t.label
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </PageContainer>
  );
}
