import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { PageContainer } from '@renderer/components/PageContainer';
import { PageHeader } from '@renderer/components/PageHeader';
import {
  TweakToolbar,
  type RiskFilter,
  type SortKey
} from '@renderer/components/TweakToolbar';
import { BulkActionDialog, type BulkItem } from '@renderer/components/BulkActionDialog';
import { Button } from '@renderer/components/ui/Button';
import { MarginRail } from '@renderer/components/almanac/MarginRail';
import { TweakSubtabs, type Subcategory } from '@renderer/components/tweaks/TweakSubtabs';
import { TweakCard } from '@renderer/components/tweaks/TweakCard';
import { TweakGradeChip } from '@renderer/components/tweaks/TweakGradeChip';
import { useTweaks, type TweakState } from '@renderer/stores/tweaks';
import type { TweakCategory, RiskLevel } from '@shared/types';

interface Props {
  category: TweakCategory;
  /** Almanac chapter number (1-based). */
  chapter?: number;
  eyebrow?: string;
  title: string;
  titleAccent?: string;
  subtitle?: string;
  /** Sub-category tabs surfaced above the search bar. The "Tümü" tab is
   *  added automatically as a prefix. */
  subcategories?: Subcategory[];
}

const RISK_RANK: Record<RiskLevel, number> = { safe: 0, moderate: 1, advanced: 2 };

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

export function CategoryPage({
  category,
  chapter = 1,
  eyebrow,
  title,
  titleAccent,
  subtitle,
  subcategories = []
}: Props) {
  const { loaded, load, byCategory, setApplied, pushRecent, riskCounts } = useTweaks();
  const [bulk, setBulk] = useState<{ mode: 'apply' | 'revert'; items: BulkItem[] } | null>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<RiskFilter>('all');
  const [sort, setSort] = useState<SortKey>('name-asc');
  const [activeSubtab, setActiveSubtab] = useState<string>('all');

  useEffect(() => {
    if (!loaded) load();
  }, [loaded, load]);

  const items = byCategory(category);

  // Per-subtab counts including "Tümü".
  const counts = useMemo(() => {
    const c: Record<string, number> = { all: items.length };
    for (const t of items) {
      const key = t.subcategory ?? 'other';
      c[key] = (c[key] ?? 0) + 1;
    }
    return c;
  }, [items]);

  // The "Tümü" tab is always available; if a tweak has no subcategory it
  // falls into a synthetic "other" tab — only surfaced when actually used.
  const tabs: Subcategory[] = useMemo(() => {
    const out = [...subcategories];
    if ((counts.other ?? 0) > 0) out.push({ id: 'other', label: 'Diğer' });
    return out;
  }, [subcategories, counts]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    let out = items;
    if (activeSubtab !== 'all') {
      out = out.filter((t) => (t.subcategory ?? 'other') === activeSubtab);
    }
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
  }, [items, activeSubtab, query, filter, sort]);

  const onToggle = async (id: string, next: boolean) => {
    try {
      const r = next
        ? await window.api.tweaks.apply(id)
        : await window.api.tweaks.revert(id);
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

  // "Hepsini uygula" should only apply tweaks the analyzer says we
  // recommend AND that aren't already applied — never blast through
  // advanced/skipped ones the user shouldn't be turning on without
  // reading the warning. "Hepsini geri al" only touches things actually
  // applied, so we don't waste time deleting already-empty registry keys.
  const recommendedPendingItems = useMemo<BulkItem[]>(
    () =>
      items
        .filter((t) => t.verdict === 'recommended' && t.available && !t.applied)
        .map((t) => ({ id: t.id, name: t.name })),
    [items]
  );
  const appliedItems = useMemo<BulkItem[]>(
    () => items.filter((t) => t.applied).map((t) => ({ id: t.id, name: t.name })),
    [items]
  );
  const applyRiskSummary = useMemo(
    () => riskCounts(recommendedPendingItems.map((i) => i.id)),
    [recommendedPendingItems, riskCounts]
  );
  const revertRiskSummary = useMemo(
    () => riskCounts(appliedItems.map((i) => i.id)),
    [appliedItems, riskCounts]
  );

  const appliedCount = appliedItems.length;

  const runBulkItem = async (
    item: BulkItem
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!bulk) return { ok: false, error: 'Bulk durumu yok' };
    try {
      const r =
        bulk.mode === 'apply'
          ? await window.api.tweaks.apply(item.id)
          : await window.api.tweaks.revert(item.id);
      if (r.ok) {
        setApplied(item.id, bulk.mode === 'apply');
        pushRecent({ id: item.id, name: item.name, ok: true });
        return { ok: true };
      }
      pushRecent({ id: item.id, name: item.name, ok: false });
      return { ok: false, error: r.message };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      pushRecent({ id: item.id, name: item.name, ok: false });
      return { ok: false, error: msg };
    }
  };

  return (
    <PageContainer
      rail={
        <MarginRail
          chapter={chapter}
          label={eyebrow ?? title}
          notes={[
            `${items.length} ENTRY`,
            appliedCount > 0 ? `${appliedCount} ACTIVE` : 'IDLE'
          ]}
        />
      }
    >
      <PageHeader
        eyebrow={eyebrow}
        title={title}
        titleAccent={titleAccent}
        subtitle={subtitle}
        actions={
          <>
            <TweakGradeChip items={items} />
            <Button
              variant="ghost"
              onClick={() => setBulk({ mode: 'revert', items: appliedItems })}
              disabled={appliedItems.length === 0}
            >
              Hepsini geri al
              {appliedItems.length > 0 && (
                <span className="ml-1 text-[11px] font-semibold opacity-70">
                  {appliedItems.length}
                </span>
              )}
            </Button>
            <Button
              variant="primary"
              onClick={() =>
                setBulk({ mode: 'apply', items: recommendedPendingItems })
              }
              disabled={recommendedPendingItems.length === 0}
            >
              Önerilenleri uygula
              {recommendedPendingItems.length > 0 && (
                <span className="ml-1 rounded-md bg-white/15 px-1.5 py-0.5 text-[11px] font-semibold">
                  {recommendedPendingItems.length}
                </span>
              )}
            </Button>
          </>
        }
      />

      {!loaded && <div className="text-xs text-text-tertiary">Yükleniyor…</div>}

      {loaded && items.length > 0 && (
        <>
          {tabs.length > 0 && (
            <TweakSubtabs
              subcategories={tabs}
              active={activeSubtab}
              onChange={setActiveSubtab}
              counts={counts}
            />
          )}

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
            <div className="vlm-stagger grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
              {filtered.map((t) => (
                <TweakCard
                  key={t.id}
                  state={t}
                  onToggle={(next) => onToggle(t.id, next)}
                  disabled={!t.available}
                  disabledReason={t.unavailableReason}
                />
              ))}
            </div>
          )}
        </>
      )}

      {loaded && items.length === 0 && (
        <div className="vlm-marginalia rounded-2xl border border-dashed border-border-subtle px-6 py-10 text-center">
          Bu bölümde kayıt yok.
        </div>
      )}

      <BulkActionDialog
        open={bulk !== null}
        onOpenChange={(o) => !o && setBulk(null)}
        title={
          bulk?.mode === 'apply'
            ? 'Önerilenleri uygula'
            : "Aktif tweak'leri geri al"
        }
        description={
          bulk?.mode === 'apply'
            ? "Sadece Vellum'un bu sistem için önerdiği ve henüz uygulanmamış tweak'ler sırayla uygulanır. Advanced/uyarı taşıyan kayıtlar tek tek onaylamanı bekler."
            : "Şu anda aktif olan tüm tweak'ler geri alınır."
        }
        riskSummary={bulk?.mode === 'apply' ? applyRiskSummary : revertRiskSummary}
        items={bulk?.items ?? []}
        runItem={runBulkItem}
        destructive={bulk?.mode === 'revert'}
        confirmLabel={bulk?.mode === 'apply' ? 'Uygula' : 'Geri al'}
        restorePointName={`Vellum · ${category} bulk ${bulk?.mode ?? ''}`.trim()}
      />
    </PageContainer>
  );
}
