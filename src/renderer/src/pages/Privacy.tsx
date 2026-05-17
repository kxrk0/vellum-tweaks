import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { PageContainer } from '@renderer/components/PageContainer';
import { PageHeader } from '@renderer/components/PageHeader';
import {
  TweakToolbar,
  type RiskFilter,
  type SortKey
} from '@renderer/components/TweakToolbar';
import { ConfirmDialog } from '@renderer/components/ConfirmDialog';
import { Button } from '@renderer/components/ui/Button';
import { BloatChecklist } from '@renderer/components/BloatChecklist';
import { MarginRail } from '@renderer/components/almanac/MarginRail';
import { ListingRow } from '@renderer/components/almanac/ListingRow';
import { useTweaks, type TweakState } from '@renderer/stores/tweaks';

const RISK_RANK = { safe: 0, moderate: 1, advanced: 2 } as const;

function applyFilter(items: TweakState[], filter: RiskFilter): TweakState[] {
  switch (filter) {
    case 'all':
      return items;
    case 'safe':
    case 'moderate':
    case 'advanced':
      return items.filter((t) => t.risk === filter);
    case 'applied':
      return items.filter((t) => t.applied);
    case 'not-applied':
      return items.filter((t) => !t.applied);
  }
}

function applySort(items: TweakState[], sort: SortKey): TweakState[] {
  const arr = items.slice();
  switch (sort) {
    case 'name-asc':
      return arr.sort((a, b) => a.name.localeCompare(b.name, 'tr'));
    case 'risk-asc':
      return arr.sort((a, b) => RISK_RANK[a.risk] - RISK_RANK[b.risk]);
    case 'applied-first':
      return arr.sort((a, b) => {
        if (a.applied !== b.applied) return a.applied ? -1 : 1;
        return a.name.localeCompare(b.name, 'tr');
      });
  }
}

type Tab = 'tweaks' | 'apps';

export function PrivacyPage() {
  const { loaded, load, byCategory, setApplied, pushRecent, riskCounts } = useTweaks();
  const [bulk, setBulk] = useState<{ mode: 'apply' | 'revert'; ids: string[] } | null>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<RiskFilter>('all');
  const [sort, setSort] = useState<SortKey>('risk-asc');
  const [tab, setTab] = useState<Tab>('tweaks');

  useEffect(() => {
    if (!loaded) load();
  }, [loaded, load]);

  const items = byCategory('privacy');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    let out = items;
    if (q) {
      out = out.filter(
        (t) =>
          t.name.toLowerCase().includes(q) ||
          t.description.toLowerCase().includes(q) ||
          t.id.toLowerCase().includes(q)
      );
    }
    out = applyFilter(out, filter);
    return applySort(out, sort);
  }, [items, query, filter, sort]);

  const allIds = useMemo(() => items.map((t) => t.id), [items]);
  const counts = useMemo(() => riskCounts(allIds), [allIds, riskCounts]);

  const onToggle = async (id: string, next: boolean) => {
    try {
      const r = next ? await window.api.tweaks.apply(id) : await window.api.tweaks.revert(id);
      const tw = items.find((t) => t.id === id);
      if (r.ok) {
        setApplied(id, next);
        pushRecent({ id, name: tw?.name ?? id, ok: true });
        toast.success(`${next ? 'Uygulandı' : 'Geri alındı'} · ${tw?.name ?? id}`);
      } else {
        pushRecent({ id, name: tw?.name ?? id, ok: false });
        toast.error(r.message ?? 'İşlem başarısız');
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  const runBulk = async () => {
    if (!bulk) return;
    let okCount = 0;
    for (const id of bulk.ids) {
      try {
        const r = bulk.mode === 'apply'
          ? await window.api.tweaks.apply(id)
          : await window.api.tweaks.revert(id);
        if (r.ok) {
          setApplied(id, bulk.mode === 'apply');
          okCount += 1;
        }
      } catch {
        /* keep going */
      }
    }
    toast.success(`${okCount}/${bulk.ids.length} işlem tamamlandı`);
  };

  const appliedCount = items.filter((t) => t.applied).length;

  return (
    <PageContainer
      rail={
        <MarginRail
          chapter={4}
          label="Gizlilik"
          notes={[
            `${items.length} ENTRY`,
            appliedCount > 0 ? `${appliedCount} ACTIVE` : 'IDLE',
            tab === 'tweaks' ? 'TWEAKS' : 'APPS'
          ]}
        />
      }
    >
      <PageHeader
        eyebrow="Gizlilik"
        title="iz."
        titleAccent="Daha az"
        subtitle="Telemetri, reklam kimliği, etkinlik geçmişi, AI öneri akışları — sessizleştir. Önyüklü uygulamaları seçerek kaldır."
        actions={
          <>
            <Button
              variant="ghost"
              onClick={() => setBulk({ mode: 'revert', ids: allIds })}
              disabled={items.length === 0}
            >
              Hepsini geri al
            </Button>
            <Button
              variant="primary"
              onClick={() => setBulk({ mode: 'apply', ids: allIds })}
              disabled={items.length === 0}
            >
              Hepsini uygula
            </Button>
          </>
        }
      />

      {/* Tab strip */}
      <div className="mb-5 flex items-center gap-1 border-b border-border-subtle">
        {(
          [
            { id: 'tweaks', label: 'Telemetri & öneriler' },
            { id: 'apps', label: 'Önyüklü uygulamalar' }
          ] as { id: Tab; label: string }[]
        ).map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`relative h-9 px-3 text-[13px] ${
              tab === t.id ? 'text-text-primary' : 'text-text-tertiary hover:text-text-secondary'
            }`}
          >
            {t.label}
            {tab === t.id && (
              <span
                className="absolute inset-x-2 -bottom-px h-0.5 rounded-full"
                style={{ background: 'linear-gradient(90deg, #ffffff, #d4d4d4)' }}
              />
            )}
          </button>
        ))}
      </div>

      {tab === 'tweaks' && loaded && items.length > 0 && (
        <>
          <TweakToolbar
            query={query}
            onQuery={setQuery}
            filter={filter}
            onFilter={setFilter}
            sort={sort}
            onSort={setSort}
            resultCount={filtered.length}
          />

          {filtered.length === 0 ? (
            <div className="vlm-marginalia rounded-2xl border border-dashed border-border-subtle px-6 py-12 text-center">
              Aramaya uyan kayıt bulunamadı.
            </div>
          ) : (
            <div
              className="overflow-hidden rounded-2xl border"
              style={{
                borderColor: 'var(--border-subtle)',
                background:
                  'linear-gradient(180deg, rgba(26, 26, 26, 0.4) 0%, rgba(16, 16, 16, 1) 100%)'
              }}
            >
              {filtered.map((t, i) => (
                <div
                  key={t.id}
                  style={{
                    borderTop: i === 0 ? 'none' : '1px solid var(--border-subtle)'
                  }}
                >
                  <ListingRow
                    index={i + 1}
                    state={t}
                    onToggle={(next) => onToggle(t.id, next)}
                    disabled={!t.available}
                    disabledReason={t.unavailableReason}
                  />
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {tab === 'apps' && <BloatChecklist />}

      <ConfirmDialog
        open={bulk !== null}
        onOpenChange={(o) => !o && setBulk(null)}
        title={bulk?.mode === 'apply' ? 'Tümünü uygula?' : 'Tümünü geri al?'}
        description={
          bulk?.mode === 'apply'
            ? 'Bu kategori altındaki tüm tweak\'ler sırayla uygulanır. Risk dağılımı:'
            : 'Bu kategori altındaki tüm tweak\'ler geri alınır.'
        }
        riskSummary={counts}
        destructive={bulk?.mode === 'revert'}
        confirmLabel={bulk?.mode === 'apply' ? 'Uygula' : 'Geri al'}
        onConfirm={runBulk}
      />
    </PageContainer>
  );
}
