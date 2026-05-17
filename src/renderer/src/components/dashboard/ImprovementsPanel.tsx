import { useMemo, useState } from 'react';
import { Sparkles, ArrowUpRight, Loader2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { Switch } from '@renderer/components/ui/Switch';
import { HintTip } from '@renderer/components/ui/Tooltip';
import { IndexNumeral } from '@renderer/components/almanac/IndexNumeral';
import { TweakGradeChip } from '@renderer/components/tweaks/TweakGradeChip';
import { cn } from '@renderer/lib/cn';
import { useTweaks, type TweakState } from '@renderer/stores/tweaks';
import type { RiskLevel, TweakCategory } from '@shared/types';

const RISK_RANK: Record<RiskLevel, number> = { safe: 0, moderate: 1, advanced: 2 };

const CATEGORY_ROUTE: Record<TweakCategory, string | null> = {
  network: '/network',
  gaming: '/gaming',
  system: '/system',
  privacy: '/privacy',
  hardware: '/hardware',
  cleanup: '/cleanup',
  services: '/services',
  startup: '/startup'
};

/**
 * Dashboard "İyileştirme önerileri" panel.
 *
 * Pulls every tweak with verdict === 'recommended' from the analyzer,
 * sorts by risk (safe-first) + name, and shows the top 5 as one-tap
 * apply rows. Above the list sits an aggregate grade for the whole
 * machine; below, a deep-link to the corresponding category page.
 *
 * The verdict comes from the main-process analyzer (default heuristic
 * in V.A; per-tweak smart analyzers in V.B). All toggles update the
 * tweak store optimistically — no waiting for refresh.
 */
export function ImprovementsPanel() {
  const tweaks = useTweaks();
  const [busyId, setBusyId] = useState<string | null>(null);

  const all: TweakState[] = useMemo(() => Object.values(tweaks.byId), [tweaks.byId]);

  const recommendations = useMemo(
    () =>
      all
        .filter((t) => t.verdict === 'recommended' && t.available && !t.applied)
        .sort((a, b) => {
          const r = RISK_RANK[a.risk] - RISK_RANK[b.risk];
          if (r !== 0) return r;
          return a.name.localeCompare(b.name, 'tr');
        }),
    [all]
  );

  const top = recommendations.slice(0, 5);

  const apply = async (t: TweakState) => {
    if (busyId) return;
    setBusyId(t.id);
    try {
      const r = await window.api.tweaks.apply(t.id);
      if (r.ok) {
        tweaks.setApplied(t.id, true);
        tweaks.pushRecent({ id: t.id, name: t.name, ok: true });
        toast.success(`Uygulandı · ${t.name}`);
      } else {
        toast.error(r.message ?? 'İşlem başarısız');
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId(null);
    }
  };

  if (!tweaks.loaded) {
    return (
      <div className="vlm-soft-card flex items-center justify-center px-6 py-10 text-[12px] text-text-tertiary">
        İyileştirmeler hesaplanıyor…
      </div>
    );
  }

  return (
    <div className="vlm-soft-card overflow-hidden">
      <div
        className="flex items-center justify-between gap-3 px-5 py-4"
        style={{ borderBottom: '1px solid var(--border-subtle)' }}
      >
        <div className="flex items-center gap-2.5">
          <span
            aria-hidden
            className="grid h-7 w-7 place-items-center rounded-lg"
            style={{
              background:
                'linear-gradient(135deg, rgba(255, 255, 255, 0.2), rgba(255, 255, 255, 0.14))',
              border: '1px solid rgba(255, 255, 255, 0.32)',
              color: 'var(--accent-soft)'
            }}
          >
            <Sparkles className="h-3.5 w-3.5" />
          </span>
          <div className="flex flex-col leading-tight">
            <span className="font-display text-[14px] font-semibold tracking-[-0.005em] text-text-primary">
              İyileştirme önerileri
            </span>
            <span className="font-mono text-[10px] uppercase tracking-[0.2em] text-text-tertiary">
              {recommendations.length} kayıt · sırada {top.length} tane
            </span>
          </div>
        </div>
        <TweakGradeChip items={all} label="Genel skor" />
      </div>

      {top.length === 0 ? (
        <div className="vlm-marginalia px-5 py-10 text-center">
          Sıraya alınacak öneri yok — sistem optimal görünüyor.
        </div>
      ) : (
        <ol className="flex flex-col">
          {top.map((t, i) => (
            <li
              key={t.id}
              className="grid grid-cols-[28px_minmax(0,1fr)_auto] items-center gap-3 px-5 py-3"
              style={{
                borderTop: i === 0 ? 'none' : '1px solid var(--border-subtle)'
              }}
            >
              <IndexNumeral value={i + 1} size="xs" />
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="truncate font-display text-[13.5px] font-semibold tracking-[-0.005em] text-text-primary">
                    {t.name}
                  </span>
                  <RiskDot risk={t.risk} />
                  {t.warning && (
                    <HintTip content={t.warning}>
                      <span
                        className="inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 font-mono text-[8.5px] font-bold uppercase tracking-[0.14em]"
                        style={{
                          color: 'var(--danger)',
                          borderColor: 'rgba(201,87,87,0.4)',
                          background: 'rgba(201,87,87,0.08)'
                        }}
                      >
                        Uyarı
                      </span>
                    </HintTip>
                  )}
                </div>
                <p className="mt-0.5 truncate text-[11.5px] text-text-secondary">
                  {t.description}
                </p>
                {CATEGORY_ROUTE[t.category] && (
                  <Link
                    to={CATEGORY_ROUTE[t.category] ?? '/'}
                    className="mt-0.5 inline-flex items-center gap-1 font-mono text-[9px] uppercase tracking-[0.18em] text-text-tertiary hover:text-text-secondary"
                  >
                    {t.category}
                    <ArrowUpRight className="h-2.5 w-2.5" />
                  </Link>
                )}
              </div>
              <div className="flex items-center justify-end">
                {busyId === t.id ? (
                  <Loader2 className="h-4 w-4 animate-spin text-accent-soft" />
                ) : (
                  <Switch
                    checked={false}
                    onCheckedChange={() => void apply(t)}
                    disabled={busyId !== null}
                    aria-label={t.name}
                  />
                )}
              </div>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function RiskDot({ risk }: { risk: RiskLevel }) {
  const color =
    risk === 'safe'
      ? 'rgba(110,166,113,0.85)'
      : risk === 'moderate'
        ? 'rgba(212,160,91,0.85)'
        : 'rgba(201,87,87,0.85)';
  const label = risk === 'safe' ? 'GÜVENLİ' : risk === 'moderate' ? 'ORTA' : 'İLERİ';
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 font-mono text-[8.5px] font-bold uppercase tracking-[0.14em]'
      )}
      style={{ color }}
    >
      <span
        aria-hidden
        className="h-1.5 w-1.5 rounded-full"
        style={{ background: color, boxShadow: `0 0 5px ${color}` }}
      />
      {label}
    </span>
  );
}
