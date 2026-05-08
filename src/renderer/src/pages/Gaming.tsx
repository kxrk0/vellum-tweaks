import { useEffect, useMemo, useRef, useState } from 'react';
import { Plus, RefreshCw, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { PageContainer } from '@renderer/components/PageContainer';
import { PageHeader } from '@renderer/components/PageHeader';
import { Button } from '@renderer/components/ui/Button';
import {
  BulkActionDialog,
  type BulkItem
} from '@renderer/components/BulkActionDialog';
import { MarginRail } from '@renderer/components/almanac/MarginRail';
import {
  TweakToolbar,
  type RiskFilter,
  type SortKey
} from '@renderer/components/TweakToolbar';
import {
  TweakSubtabs,
  type Subcategory
} from '@renderer/components/tweaks/TweakSubtabs';
import { TweakCard } from '@renderer/components/tweaks/TweakCard';
import { TweakGradeChip } from '@renderer/components/tweaks/TweakGradeChip';
import { GameCard } from '@renderer/components/games/GameCard';
import { GameDetailModal } from '@renderer/components/games/GameDetailModal';
import { AddGameDialog } from '@renderer/components/games/AddGameDialog';
import { useGames } from '@renderer/stores/games';
import { useTweaks, type TweakState } from '@renderer/stores/tweaks';
import type { DetectedGame, GameProfile, RiskLevel } from '@shared/types';

const SUBCATEGORIES: Subcategory[] = [
  { id: 'input', label: 'Tepki' },
  { id: 'core', label: 'Çekirdek' },
  { id: 'performance', label: 'Performans' },
  { id: 'mouse', label: 'Mouse' },
  { id: 'power', label: 'Güç' }
];

const RISK_RANK: Record<RiskLevel, number> = { safe: 0, moderate: 1, advanced: 2 };

function applyRiskFilter(items: TweakState[], filter: RiskFilter): TweakState[] {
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

export function GamingPage() {
  const profiles = useGames((s) => s.profiles);
  const detected = useGames((s) => s.detected);
  const hydrated = useGames((s) => s.hydrated);
  const refreshing = useGames((s) => s.refreshing);
  const loadProfiles = useGames((s) => s.loadProfiles);
  const refreshDetected = useGames((s) => s.refreshDetected);
  const loadCovers = useGames((s) => s.loadCovers);
  const loadPrefs = useGames((s) => s.loadPrefs);
  const boost = useGames((s) => s.boost);

  const tweaks = useTweaks();
  // Detail modal state is split: `detailGame` keeps the data alive across
  // the close animation, while `detailOpen` drives Radix's open/closed
  // transitions. Conditional-mounting the modal directly off the data
  // would unmount it the instant `onOpenChange(false)` fires, killing the
  // exit animation and flashing the screen blank.
  const [detailGame, setDetailGame] = useState<{
    profile: GameProfile;
    game: DetectedGame;
  } | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const detailUnmountTimer = useRef<number | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [bulk, setBulk] = useState<{ mode: 'apply' | 'revert'; items: BulkItem[] } | null>(null);

  // Tweak section state — mirrors CategoryPage.
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<RiskFilter>('all');
  const [sort, setSort] = useState<SortKey>('name-asc');
  const [activeSubtab, setActiveSubtab] = useState<string>('all');

  useEffect(() => {
    if (profiles.length === 0) void loadProfiles();
    if (!hydrated) void refreshDetected(false);
    if (!tweaks.loaded) void tweaks.load();
    void loadCovers();
    void loadPrefs();
  }, [profiles.length, hydrated, loadProfiles, refreshDetected, loadCovers, loadPrefs, tweaks]);

  const profileById = useMemo(() => {
    const m = new Map<string, GameProfile>();
    for (const p of profiles) m.set(p.id, p);
    return m;
  }, [profiles]);

  const onRefresh = async () => {
    await refreshDetected(true);
    toast.success(`${detected.length} oyun listelendi`);
  };

  const removeManual = async (profileId: string) => {
    await window.api.games.removeManual(profileId);
    await refreshDetected(true);
    setDetailOpen(false);
    if (detailUnmountTimer.current !== null) {
      window.clearTimeout(detailUnmountTimer.current);
    }
    detailUnmountTimer.current = window.setTimeout(() => {
      setDetailGame(null);
      detailUnmountTimer.current = null;
    }, 280);
    toast.success('Listeden kaldırıldı');
  };

  const gamingTweaks = tweaks.byCategory('gaming');

  // Per-subtab counts including "Tümü".
  const counts = useMemo(() => {
    const c: Record<string, number> = { all: gamingTweaks.length };
    for (const t of gamingTweaks) {
      const key = t.subcategory ?? 'other';
      c[key] = (c[key] ?? 0) + 1;
    }
    return c;
  }, [gamingTweaks]);

  const tabs: Subcategory[] = useMemo(() => {
    const out = [...SUBCATEGORIES];
    if ((counts.other ?? 0) > 0) out.push({ id: 'other', label: 'Diğer' });
    return out;
  }, [counts]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    let out = gamingTweaks;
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
    out = applyRiskFilter(out, filter);
    return applySort(out, sort);
  }, [gamingTweaks, activeSubtab, query, filter, sort]);

  const recommendedPendingItems = useMemo<BulkItem[]>(
    () =>
      gamingTweaks
        .filter((t) => t.verdict === 'recommended' && t.available && !t.applied)
        .map((t) => ({ id: t.id, name: t.name })),
    [gamingTweaks]
  );
  const appliedItems = useMemo<BulkItem[]>(
    () => gamingTweaks.filter((t) => t.applied).map((t) => ({ id: t.id, name: t.name })),
    [gamingTweaks]
  );
  const applyRiskSummary = useMemo(
    () => tweaks.riskCounts(recommendedPendingItems.map((i) => i.id)),
    [recommendedPendingItems, tweaks]
  );
  const revertRiskSummary = useMemo(
    () => tweaks.riskCounts(appliedItems.map((i) => i.id)),
    [appliedItems, tweaks]
  );
  const appliedCount = appliedItems.length;

  const onToggle = async (id: string, next: boolean) => {
    try {
      const r = next ? await window.api.tweaks.apply(id) : await window.api.tweaks.revert(id);
      const tw = gamingTweaks.find((t) => t.id === id);
      if (r.ok) {
        tweaks.setApplied(id, next);
        tweaks.pushRecent({ id, name: tw?.name ?? id, ok: true });
        toast.success(`${next ? 'Uygulandı' : 'Geri alındı'} · ${tw?.name ?? id}`);
      } else {
        tweaks.pushRecent({ id, name: tw?.name ?? id, ok: false });
        toast.error(r.message ?? 'İşlem başarısız');
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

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
        tweaks.setApplied(item.id, bulk.mode === 'apply');
        tweaks.pushRecent({ id: item.id, name: item.name, ok: true });
        return { ok: true };
      }
      tweaks.pushRecent({ id: item.id, name: item.name, ok: false });
      return { ok: false, error: r.message };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      tweaks.pushRecent({ id: item.id, name: item.name, ok: false });
      return { ok: false, error: msg };
    }
  };

  const isBoostingProfile = (profileId: string) =>
    boost.profileId === profileId &&
    boost.phase !== 'idle' &&
    boost.phase !== 'launched' &&
    boost.phase !== 'error';

  return (
    <PageContainer
      rail={
        <MarginRail
          chapter={2}
          label="Oyun"
          notes={[
            `${detected.length} GAME`,
            `${gamingTweaks.length} TWEAK`,
            appliedCount > 0 ? `${appliedCount} ACTIVE` : 'IDLE'
          ]}
        />
      }
    >
      <PageHeader
        eyebrow="Oyun"
        title="öncelik."
        titleAccent="Girişte"
        subtitle="Oyununa hazırlan, FPS hatlarını sıkıla. LagoFast benzeri tek tıkla boost — lokal optimizasyon, gerçek tweak'ler, geri alınabilir."
      />

      {/* === Game library ================================================== */}
      <section className="vlm-spread-in vlm-spread-in-2 mb-12">
        <div className="mb-4 flex items-center gap-3">
          <span
            className="font-mono text-[10px] font-bold uppercase tracking-[0.32em]"
            style={{ color: 'var(--gold-soft)' }}
          >
            № I
          </span>
          <span className="font-display text-[13px] font-semibold tracking-[-0.005em] text-text-secondary">
            OYUN KÜTÜPHANESİ
          </span>
          <span
            aria-hidden
            className="vlm-rule-grow h-px flex-1"
            style={{
              background: 'linear-gradient(90deg, rgba(180,122,217,0.55), transparent)'
            }}
          />
          <button
            type="button"
            onClick={onRefresh}
            disabled={refreshing}
            className="inline-flex h-7 items-center gap-1.5 rounded-md border border-border-default bg-bg-elevated px-2.5 font-mono text-[10px] font-bold uppercase tracking-[0.16em] text-text-secondary hover:text-text-primary disabled:opacity-50"
          >
            {refreshing ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <RefreshCw className="h-3 w-3" />
            )}
            Yenile
          </button>
          <button
            type="button"
            onClick={() => setAddOpen(true)}
            className="vlm-outline-pill inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 font-mono text-[10px] font-bold uppercase tracking-[0.18em]"
          >
            <Plus className="h-3 w-3" style={{ color: 'var(--accent-soft)' }} />
            <span className="aurora-text">Manuel ekle</span>
          </button>
        </div>

        {!hydrated ? (
          <div className="vlm-marginalia rounded-2xl border border-dashed border-border-subtle px-6 py-14 text-center">
            Oyunlar taranıyor…
          </div>
        ) : detected.length === 0 ? (
          <div className="vlm-marginalia rounded-2xl border border-dashed border-border-subtle px-6 py-14 text-center">
            Hiç oyun algılanmadı. Steam, Epic veya Riot kuruluysa &quot;Yenile&quot; ile tekrar dene — ya da &quot;Manuel ekle&quot; ile bir .exe seç.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {detected.map((game) => {
              const profile = profileById.get(game.profileId);
              if (!profile) return null;
              return (
                <GameCard
                  key={game.profileId}
                  profile={profile}
                  game={game}
                  busy={isBoostingProfile(game.profileId)}
                  onOpen={() => {
                    if (detailUnmountTimer.current !== null) {
                      window.clearTimeout(detailUnmountTimer.current);
                      detailUnmountTimer.current = null;
                    }
                    setDetailGame({ profile, game });
                    setDetailOpen(true);
                  }}
                />
              );
            })}
          </div>
        )}
      </section>

      {/* === Recommended tweaks ============================================ */}
      <section className="vlm-spread-in vlm-spread-in-3">
        <div className="mb-4 flex items-center gap-3">
          <span
            className="font-mono text-[10px] font-bold uppercase tracking-[0.32em]"
            style={{ color: 'var(--gold-soft)' }}
          >
            № II
          </span>
          <span className="font-display text-[13px] font-semibold tracking-[-0.005em] text-text-secondary">
            ÖNERİLEN TWEAK&apos;LER
          </span>
          <span
            aria-hidden
            className="vlm-rule-grow h-px flex-1"
            style={{
              background: 'linear-gradient(90deg, rgba(201,160,99,0.55), transparent)'
            }}
          />
          <TweakGradeChip items={gamingTweaks} />
          <Button
            variant="ghost"
            size="sm"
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
            size="sm"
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
        </div>

        {!tweaks.loaded ? (
          <div className="vlm-marginalia">Yükleniyor…</div>
        ) : gamingTweaks.length === 0 ? (
          <div className="vlm-marginalia rounded-2xl border border-dashed border-border-subtle px-6 py-12 text-center">
            Bu kategoride tweak bulunamadı.
          </div>
        ) : (
          <>
            <TweakSubtabs
              subcategories={tabs}
              active={activeSubtab}
              onChange={setActiveSubtab}
              counts={counts}
            />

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
      </section>

      {/* Modals — keep mounted for the full Radix close transition (~280ms),
          then drop the data after the animation finishes so we don't flash
          stale content on the next open. */}
      {detailGame && (
        <GameDetailModal
          open={detailOpen}
          onOpenChange={(o) => {
            if (o) {
              setDetailOpen(true);
              return;
            }
            setDetailOpen(false);
            if (detailUnmountTimer.current !== null) {
              window.clearTimeout(detailUnmountTimer.current);
            }
            detailUnmountTimer.current = window.setTimeout(() => {
              setDetailGame(null);
              detailUnmountTimer.current = null;
            }, 280);
          }}
          profile={detailGame.profile}
          game={detailGame.game}
          onRemoveManual={
            detailGame.game.source === 'manual'
              ? () => removeManual(detailGame.game.profileId)
              : undefined
          }
        />
      )}

      <AddGameDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        onAdded={() => void refreshDetected(true)}
      />

      <BulkActionDialog
        open={bulk !== null}
        onOpenChange={(o) => !o && setBulk(null)}
        title={
          bulk?.mode === 'apply' ? 'Önerilenleri uygula' : "Aktif tweak'leri geri al"
        }
        description={
          bulk?.mode === 'apply'
            ? "Vellum'un bu sistem için önerdiği ve henüz uygulanmamış oyun tweak'leri uygulanacak."
            : "Aktif tüm oyun tweak'leri geri alınacak."
        }
        riskSummary={bulk?.mode === 'apply' ? applyRiskSummary : revertRiskSummary}
        items={bulk?.items ?? []}
        runItem={runBulkItem}
        destructive={bulk?.mode === 'revert'}
        confirmLabel={bulk?.mode === 'apply' ? 'Uygula' : 'Geri al'}
        restorePointName={`Vellum · gaming bulk ${bulk?.mode ?? ''}`.trim()}
      />
    </PageContainer>
  );
}
