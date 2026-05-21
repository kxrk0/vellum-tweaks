import { useEffect, useState } from 'react';
import { Play, Loader2, Trash2, ArrowRight, ImagePlus, ImageOff, Maximize2 } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription
} from '@renderer/components/ui/Dialog';
import { useTweaks } from '@renderer/stores/tweaks';
import { startBoost, useGames } from '@renderer/stores/games';
import { toast } from 'sonner';
import type { DetectedGame, GameProfile, SystemInfo } from '@shared/types';
import { GameIcon } from './GameIcon';
import { fileUrl } from './GameCard';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  profile: GameProfile;
  game: DetectedGame;
  onRemoveManual?: () => void;
}

/**
 * Per-game detail panel. Shows the curated tweak list, the static "best
 * in-game settings" notes, the launch URI/exe, and a Boost & Play CTA with a
 * sessionOnly toggle for auto-revert on game exit.
 */
export function GameDetailModal({
  open,
  onOpenChange,
  profile,
  game,
  onRemoveManual
}: Props) {
  const [sessionOnly, setSessionOnly] = useState(true);
  const [busy, setBusy] = useState(false);
  const [coverBusy, setCoverBusy] = useState(false);
  const { byId } = useTweaks();
  const customCoverPath = useGames((s) => s.customCovers[profile.id]);
  const setCover = useGames((s) => s.setCover);
  const removeCover = useGames((s) => s.removeCover);

  const prefs = useGames((s) => s.prefsByProfile[profile.id] ?? {});
  const setTrueStretch = useGames((s) => s.setTrueStretch);
  const [gpuVendor, setGpuVendor] = useState<SystemInfo['gpuVendor'] | null>(null);

  useEffect(() => {
    let live = true;
    window.api.system.getInfo().then((info) => {
      if (!live) return;
      setGpuVendor(info.gpuVendor);
    }).catch(() => undefined);
    return () => { live = false };
  }, []);

  const showTrueStretch = gpuVendor === 'nvidia';

  const tweakNames = profile.tweakIds.map((id) => ({
    id,
    name: byId[id]?.name ?? id
  }));

  const onPickCover = async () => {
    setCoverBusy(true);
    try {
      const picked = await window.api.games.openImageDialog();
      if (!picked) return;
      const ok = await setCover(profile.id, picked);
      if (ok) toast.success('Kapak güncellendi');
      else toast.error('Kapak ayarlanamadı');
    } finally {
      setCoverBusy(false);
    }
  };

  const onClearCover = async () => {
    setCoverBusy(true);
    try {
      await removeCover(profile.id);
      toast.success('Kapak kaldırıldı');
    } finally {
      setCoverBusy(false);
    }
  };

  const onBoost = async () => {
    setBusy(true);
    startBoost(profile.id);
    const r = await window.api.games.boostAndPlay({
      profileId: profile.id,
      sessionOnly
    });
    setBusy(false);
    if (!r.ok) {
      toast.error(`Boost başlatılamadı: ${r.error ?? 'bilinmeyen'}`);
      return;
    }
    onOpenChange(false);
  };

  const accent = profile.accent ?? 'b47ad9';

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[640px] overflow-hidden p-0">
        <span
          aria-hidden
          className="pointer-events-none absolute inset-x-12 top-0 h-px"
          style={{
            background: `linear-gradient(90deg, transparent, #${accent}99, #c9a06399, transparent)`
          }}
        />

        <div className="px-6 pt-6 pb-2">
          <div className="flex items-start gap-4">
            <div
              className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl"
              style={{
                background: `linear-gradient(135deg, #${accent}44, #c9a06322)`,
                border: `1px solid #${accent}66`,
                boxShadow: `0 8px 24px -10px #${accent}88`,
                color: `#${accent}`
              }}
            >
              <GameIcon profileId={profile.id} size={32} />
            </div>
            <div className="min-w-0 flex-1">
              <DialogTitle className="font-display text-[22px]">
                {game.name}
              </DialogTitle>
              <DialogDescription className="mt-0.5 font-mono text-[10.5px] uppercase tracking-[0.18em]">
                {profile.genre.toUpperCase()} · {SOURCE_LABEL[game.source]}
              </DialogDescription>
              <div className="mt-1 truncate text-[11.5px] text-text-tertiary">
                {game.installPath}
              </div>
            </div>
          </div>
        </div>

        {/* Cover management strip — user supplies their own image. */}
        <div
          className="mx-6 mb-2 mt-3 flex items-center gap-3 rounded-xl border px-3 py-2.5"
          style={{
            borderColor: 'var(--border-subtle)',
            background:
              'linear-gradient(180deg, rgba(31,21,38,0.4) 0%, rgba(20,14,26,0.85) 100%)'
          }}
        >
          <div
            className="grid h-12 w-[68px] shrink-0 place-items-center overflow-hidden rounded-lg"
            style={{
              background: customCoverPath
                ? '#000'
                : 'rgba(180,122,217,0.05)',
              border: '1px solid var(--border-subtle)'
            }}
          >
            {customCoverPath ? (
              <img
                src={fileUrl(customCoverPath)}
                alt=""
                className="h-full w-full object-cover"
              />
            ) : (
              <ImageOff className="h-3.5 w-3.5 text-text-muted" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div className="font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-[var(--gold-soft)]">
              Kart kapağı
            </div>
            <div className="mt-0.5 text-[11.5px] leading-[1.45] text-text-secondary">
              {customCoverPath
                ? 'Sahip olduğun bir görsel kullanılıyor — istediğin zaman değiştirebilirsin.'
                : 'Kendi görselin (PNG / JPG / WEBP) — Vellum lokal olarak saklar, başka yere göndermez.'}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={onPickCover}
              disabled={coverBusy}
              className="vlm-outline-pill-soft inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-text-secondary hover:text-text-primary disabled:opacity-50"
            >
              {coverBusy ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <ImagePlus className="h-3 w-3" />
              )}
              {customCoverPath ? 'Değiştir' : 'Ekle'}
            </button>
            {customCoverPath && (
              <button
                type="button"
                onClick={onClearCover}
                disabled={coverBusy}
                className="vlm-outline-pill-soft inline-flex h-8 items-center gap-1 rounded-lg px-2 font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-text-tertiary hover:border-[rgba(201,87,87,0.4)] hover:text-danger disabled:opacity-50"
                aria-label="Kapağı kaldır"
              >
                <Trash2 className="h-3 w-3" />
              </button>
            )}
          </div>
        </div>

        {/* True Stretch row — NVIDIA-only */}
        {showTrueStretch && (
          <section
            className="mx-6 mb-2 flex items-center gap-3 rounded-xl border px-3 py-3"
            style={{
              borderColor: 'var(--border-subtle)',
              background:
                'linear-gradient(180deg, rgba(31,21,38,0.4) 0%, rgba(20,14,26,0.85) 100%)'
            }}
          >
            <div
              className="grid h-9 w-9 shrink-0 place-items-center rounded-lg"
              style={{
                background:
                  'linear-gradient(135deg, rgba(180,122,217,0.18), rgba(201,160,99,0.12))',
                border: '1px solid rgba(180,122,217,0.3)',
                color: 'var(--accent-soft)'
              }}
            >
              <Maximize2 className="h-4 w-4" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="font-display text-[13px] font-semibold tracking-[-0.005em] text-text-primary">
                True Stretch
              </div>
              <div className="mt-0.5 text-[11.5px] leading-[1.45] text-text-secondary">
                4:3 oyunlar tüm panele yayılır. Boost &amp; Play sırasında
                NVIDIA scaling Full-Screen&apos;e alınır, oyun çıkınca eski haline döner.
              </div>
            </div>
            <input
              type="checkbox"
              checked={prefs.trueStretch === true}
              onChange={async (e) => {
                const ok = await setTrueStretch(profile.id, e.target.checked);
                if (!ok) toast.error('True Stretch tercihi kaydedilemedi');
              }}
              className="h-4 w-4 shrink-0 accent-[var(--accent)]"
              aria-label="True Stretch"
            />
          </section>
        )}

        <div className="grid max-h-[60vh] grid-cols-1 gap-5 overflow-auto px-6 pb-6 pt-4 sm:grid-cols-2">
          {/* Tweak list column */}
          <section>
            <h4 className="mb-2.5 flex items-center gap-2 font-mono text-[10px] font-bold uppercase tracking-[0.28em] text-[var(--gold-soft)]">
              <span aria-hidden className="vlm-rule" />
              Uygulanacak tweak'ler
            </h4>
            <ul className="flex flex-col gap-1.5">
              {tweakNames.map((t, i) => (
                <li
                  key={t.id}
                  className="flex items-baseline gap-2 text-[12.5px]"
                >
                  <span className="font-mono text-[9.5px] uppercase tracking-[0.18em] text-text-muted">
                    {(i + 1).toString().padStart(2, '0')}
                  </span>
                  <span className="text-text-primary">{t.name}</span>
                </li>
              ))}
            </ul>
          </section>

          {/* Best in-game settings column */}
          <section>
            <h4 className="mb-2.5 flex items-center gap-2 font-mono text-[10px] font-bold uppercase tracking-[0.28em] text-[var(--gold-soft)]">
              <span aria-hidden className="vlm-rule" />
              İdeal oyun-içi ayarlar
            </h4>
            {profile.bestSettings && profile.bestSettings.length > 0 ? (
              <div className="flex flex-col gap-3">
                {profile.bestSettings.map((s) => (
                  <div key={s.heading}>
                    <div className="mb-1 font-display text-[12px] font-semibold text-text-secondary">
                      {s.heading}
                    </div>
                    <ul className="ml-2 flex flex-col gap-0.5">
                      {s.items.map((item, i) => (
                        <li
                          key={i}
                          className="text-[11.5px] leading-[1.55] text-text-tertiary"
                        >
                          · {item}
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            ) : (
              <p className="vlm-marginalia">
                Bu oyun için ayar notu henüz eklenmedi.
              </p>
            )}
          </section>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 border-t border-border-subtle px-6 py-4">
          <label className="flex cursor-pointer items-center gap-2 text-[11.5px] text-text-secondary">
            <input
              type="checkbox"
              checked={sessionOnly}
              onChange={(e) => setSessionOnly(e.target.checked)}
              className="h-3.5 w-3.5 accent-[var(--accent)]"
            />
            <span>Sadece bu seansta — oyun çıkışında geri al</span>
          </label>

          <div className="flex items-center gap-2">
            {onRemoveManual && (
              <button
                type="button"
                onClick={onRemoveManual}
                className="vlm-outline-pill-soft inline-flex h-9 items-center gap-1.5 rounded-xl px-3 font-mono text-[10.5px] font-bold uppercase tracking-[0.18em] text-text-tertiary hover:text-text-primary"
              >
                <Trash2 className="h-3 w-3" />
                Kaldır
              </button>
            )}
            {game.launchUri && (
              <span
                aria-hidden
                className="hidden items-center gap-1 font-mono text-[9.5px] uppercase tracking-[0.18em] text-text-muted sm:inline-flex"
              >
                {launchUriHost(game.launchUri)}
              </span>
            )}
            <button
              type="button"
              onClick={onBoost}
              disabled={busy}
              className="vlm-outline-pill group/btn inline-flex h-10 items-center gap-2 rounded-xl px-4 font-mono text-[11px] font-bold uppercase tracking-[0.22em]"
            >
              {busy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-accent-soft" />
              ) : (
                <Play
                  className="h-3 w-3 transition-transform duration-200 group-hover/btn:scale-110"
                  style={{ color: 'var(--accent-soft)' }}
                />
              )}
              <span className="aurora-text">Boost &amp; Play</span>
              <ArrowRight
                className="h-3 w-3 opacity-75 transition-transform duration-200 group-hover/btn:translate-x-0.5"
                style={{ color: 'var(--gold-soft)' }}
              />
            </button>
          </div>
        </div>
        {gpuVendor && gpuVendor !== 'nvidia' && (
          <div className="border-t border-border-subtle px-6 py-2 text-center font-mono text-[10px] uppercase tracking-[0.18em] text-text-muted">
            True Stretch · AMD ve Intel desteği yakında
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

const SOURCE_LABEL: Record<DetectedGame['source'], string> = {
  steam: 'Steam',
  epic: 'Epic Games',
  riot: 'Riot Client',
  battlenet: 'Battle.net',
  ubisoft: 'Ubisoft Connect',
  ea: 'EA',
  rockstar: 'Rockstar',
  gog: 'GOG Galaxy',
  manual: 'Manuel'
};

function launchUriHost(uri: string): string {
  const m = uri.match(/^([^:]+):/);
  return m ? m[1]!.toUpperCase() : 'EXE';
}
