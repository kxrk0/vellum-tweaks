import { useEffect, useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { toast } from 'sonner';
import { PageContainer } from '@renderer/components/PageContainer';
import { PageHeader } from '@renderer/components/PageHeader';
import { Switch } from '@renderer/components/ui/Switch';
import { MarginRail } from '@renderer/components/almanac/MarginRail';
import { IndexNumeral } from '@renderer/components/almanac/IndexNumeral';
import type { StartupItem } from '@shared/types';

const SCOPE_GROUPS: Array<{
  scope: StartupItem['scope'];
  numeral: string;
  label: string;
  rule: string;
}> = [
  {
    scope: 'TaskScheduler',
    numeral: 'I',
    label: 'TASKSCHEDULER',
    rule: 'linear-gradient(90deg, rgba(255, 255, 255, 0.55), transparent)'
  },
  {
    scope: 'HKCU\\Run',
    numeral: 'II',
    label: 'HKCU · RUN',
    rule: 'linear-gradient(90deg, rgba(255, 255, 255, 0.55), transparent)'
  },
  {
    scope: 'HKLM\\Run',
    numeral: 'III',
    label: 'HKLM · RUN',
    rule: 'linear-gradient(90deg, rgba(212,160,91,0.55), transparent)'
  },
  {
    scope: 'StartupFolder',
    numeral: 'IV',
    label: 'STARTUP FOLDER',
    rule: 'linear-gradient(90deg, rgba(110,166,113,0.55), transparent)'
  }
];

export function StartupPage() {
  const [items, setItems] = useState<StartupItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [query, setQuery] = useState('');

  const load = async () => {
    setLoading(true);
    try {
      setItems(await window.api.startup.list());
    } catch (e) {
      toast.error(`Liste alınamadı: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const toggle = async (item: StartupItem, enabled: boolean) => {
    const id = `${item.scope}:${item.identifier}`;
    setBusy(id);
    try {
      const r = await window.api.startup.setEnabled(item, enabled);
      if (r.ok) {
        toast.success(`${item.name}: ${enabled ? 'açıldı' : 'kapatıldı'}`);
        await load();
      } else {
        toast.error(r.message ?? 'Başarısız');
      }
    } finally {
      setBusy(null);
    }
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (i) =>
        i.name.toLowerCase().includes(q) ||
        i.command.toLowerCase().includes(q) ||
        (i.publisher?.toLowerCase().includes(q) ?? false)
    );
  }, [items, query]);

  const grouped = useMemo(() => {
    const out: Record<StartupItem['scope'], StartupItem[]> = {
      TaskScheduler: [],
      'HKCU\\Run': [],
      'HKLM\\Run': [],
      StartupFolder: []
    };
    for (const i of filtered) out[i.scope].push(i);
    return out;
  }, [filtered]);

  const enabledCount = useMemo(
    () => items.filter((i) => i.enabled).length,
    [items]
  );

  let runningIndex = 0;

  return (
    <PageContainer
      rail={
        <MarginRail
          chapter={6}
          label="Başlangıç"
          notes={[
            `${items.length} BOARDING`,
            `${enabledCount} CLEARED`,
            query ? `${filtered.length} MATCH` : 'ALL VISIBLE'
          ]}
        />
      }
    >
      <PageHeader
        eyebrow="Başlangıç"
        title="açılış."
        titleAccent="Daha hafif bir"
        subtitle="Windows ile birlikte açılan uygulamaları ve görevleri tek panelden yönet — sistem çekirdeğinin altına in."
      />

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
            placeholder="Boarding pass'larda ara…"
            className="ml-2 flex-1 bg-transparent text-[13px] text-text-primary outline-none placeholder:text-text-muted"
          />
        </div>
        <div className="font-mono text-[10.5px] uppercase tracking-[0.18em] text-text-tertiary">
          {filtered.length} kayıt
        </div>
      </div>

      {loading && (
        <div className="vlm-marginalia rounded-2xl border border-dashed border-border-subtle px-6 py-10 text-center">
          Liste alınıyor…
        </div>
      )}

      {!loading && filtered.length === 0 && (
        <div className="vlm-marginalia rounded-2xl border border-dashed border-border-subtle px-6 py-12 text-center">
          {query
            ? 'Aramaya uyan kayıt bulunamadı.'
            : 'Listelenecek başlangıç öğesi bulunamadı.'}
        </div>
      )}

      {!loading && filtered.length > 0 && (
        <div className="vlm-spread-in vlm-spread-in-3 flex flex-col gap-10">
          {SCOPE_GROUPS.map((group) => {
            const groupItems = grouped[group.scope];
            if (groupItems.length === 0) return null;
            return (
              <section key={group.scope}>
                <div className="mb-3 flex items-center gap-3">
                  <span
                    className="font-mono text-[10px] font-bold uppercase tracking-[0.32em]"
                    style={{ color: 'var(--gold-soft)' }}
                  >
                    № {group.numeral}
                  </span>
                  <span className="font-display text-[13px] font-semibold tracking-[-0.005em] text-text-secondary">
                    {group.label}
                  </span>
                  <span
                    aria-hidden
                    className="vlm-rule-grow h-px flex-1"
                    style={{ background: group.rule }}
                  />
                  <span className="font-mono text-[10.5px] uppercase tracking-[0.16em] text-text-tertiary">
                    {groupItems.length} pass
                  </span>
                </div>

                <div
                  className="overflow-hidden rounded-2xl border"
                  style={{
                    borderColor: 'var(--border-subtle)',
                    background:
                      'linear-gradient(180deg, rgba(26, 26, 26, 0.4) 0%, rgba(16, 16, 16, 1) 100%)'
                  }}
                >
                  {groupItems.map((item, i) => {
                    runningIndex += 1;
                    const id = `${item.scope}:${item.identifier}`;
                    const isBusy = busy === id;
                    return (
                      <div
                        key={id}
                        className="group relative grid grid-cols-[44px_auto_minmax(0,1fr)] items-center gap-4 px-5 py-4 transition-colors duration-200 hover:bg-[rgba(255, 255, 255, 0.04)]"
                        style={{
                          borderTop: i === 0 ? 'none' : '1px solid var(--border-subtle)'
                        }}
                      >
                        <div className="self-start pt-0.5 transition-transform duration-200 group-hover:scale-[1.06]">
                          <IndexNumeral value={runningIndex} size="sm" />
                        </div>

                        <Switch
                          checked={item.enabled}
                          onCheckedChange={(v) => toggle(item, v)}
                          disabled={isBusy}
                          aria-label={item.name}
                        />

                        <div className="min-w-0">
                          <div className="flex flex-wrap items-baseline gap-2">
                            <span className="font-display text-[14px] font-semibold tracking-[-0.005em] text-text-primary">
                              {item.name}
                            </span>
                            {item.publisher && (
                              <span className="font-mono text-[10.5px] uppercase tracking-[0.14em] text-text-tertiary">
                                · {item.publisher}
                              </span>
                            )}
                          </div>
                          <div className="truncate font-mono text-[10.5px] uppercase tracking-[0.1em] text-text-muted">
                            {item.command}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </PageContainer>
  );
}
