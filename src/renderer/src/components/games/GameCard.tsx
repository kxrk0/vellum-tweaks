import { useState } from 'react';
import { Play, Loader2, ArrowRight } from 'lucide-react';
import type { DetectedGame, GameProfile } from '@shared/types';
import { useGames } from '@renderer/stores/games';
import { GameIcon } from './GameIcon';

/** Convert a Windows-style absolute path into a CSP-friendly file:// URL. */
export function fileUrl(p: string): string {
  const normalized = p.replace(/\\/g, '/');
  return `file:///${encodeURI(normalized).replace(/^\/+/, '')}`;
}

const SOURCE_LABELS: Record<DetectedGame['source'], string> = {
  steam: 'STEAM',
  epic: 'EPIC',
  riot: 'RIOT',
  battlenet: 'BATTLE.NET',
  ubisoft: 'UBISOFT',
  ea: 'EA',
  rockstar: 'ROCKSTAR',
  gog: 'GOG',
  manual: 'MANUEL'
};

interface Props {
  profile: GameProfile;
  game: DetectedGame;
  busy?: boolean;
  onOpen: () => void;
}

/**
 * Game library card. Layout:
 *   ┌──────────────────────────────┐
 *   │ [16:9 cover image]           │
 *   │                       STEAM  │ ← source chip overlay
 *   ├──────────────────────────────┤
 *   │ Counter-Strike 2              │
 *   │ FPS · 11 TWEAK                │
 *   ├──────────────────────────────┤
 *   │ ▷  BOOST & PLAY            →  │
 *   └──────────────────────────────┘
 *
 * Cover image strategy:
 *   • If `profile.headerUrl` is set, render <img> from that URL (Steam CDN
 *     for Steam-detected games — the same pattern third-party launchers
 *     like GOG Galaxy or Heroic use).
 *   • If absent or load fails, render a typographic lettermark — the game's
 *     name in display Sora over a gradient surface, with the GameIcon
 *     glyph as a low-opacity watermark.
 */
export function GameCard({ profile, game, busy, onOpen }: Props) {
  const accent = profile.accent ?? 'f5a623';
  const [imgFailed, setImgFailed] = useState(false);
  const customCoverPath = useGames((s) => s.customCovers[profile.id]);
  const showCustom = !!customCoverPath;
  const showHeader = !showCustom && profile.headerUrl && !imgFailed;
  const headerStyle = profile.headerStyle ?? 'cover';

  return (
    <article className="vlm-soft-card group relative flex flex-col overflow-hidden transition-all duration-300 hover:-translate-y-0.5 hover:border-[rgba(255, 255, 255, 0.35)] hover:shadow-[0_18px_40px_-18px_rgba(0,0,0,0.55),0_0_0_1px_rgba(255, 255, 255, 0.18)]">
      {/* Header — custom cover wins, then Steam header, then lettermark */}
      <button
        type="button"
        onClick={onOpen}
        className="relative block aspect-[16/9] w-full overflow-hidden text-left"
        aria-label={game.name}
      >
        {showCustom && (
          <img
            src={fileUrl(customCoverPath)}
            alt=""
            className="absolute inset-0 h-full w-full object-cover transition-transform duration-700 group-hover:scale-[1.04]"
          />
        )}
        {showHeader && headerStyle === 'cover' && (
          <img
            src={profile.headerUrl}
            alt=""
            className="absolute inset-0 h-full w-full object-cover transition-transform duration-700 group-hover:scale-[1.04]"
            onError={() => setImgFailed(true)}
            referrerPolicy="no-referrer"
          />
        )}
        {showHeader && headerStyle === 'logo' && (
          <LogoOnGradient
            profile={profile}
            accent={accent}
            url={profile.headerUrl!}
            onError={() => setImgFailed(true)}
          />
        )}
        {!showCustom && !showHeader && <Lettermark profile={profile} accent={accent} />}
        {/* Bottom gradient veil for legibility of source chip */}
        <span
          aria-hidden
          className="pointer-events-none absolute inset-x-0 bottom-0 h-2/3"
          style={{
            background:
              'linear-gradient(180deg, transparent 0%, rgba(16, 16, 16, 0.0) 40%, rgba(16, 16, 16, 0.65) 100%)'
          }}
        />
        {/* Source chip top-right */}
        <span
          className="pointer-events-none absolute right-3 top-3 rounded-full border px-2 py-0.5 font-mono text-[9px] font-bold uppercase tracking-[0.2em] text-text-secondary backdrop-blur-md"
          style={{
            background: 'rgba(14, 14, 14, 0.55)',
            borderColor: 'rgba(255,255,255,0.08)'
          }}
        >
          {SOURCE_LABELS[game.source]}
        </span>
      </button>

      {/* Body */}
      <button
        type="button"
        onClick={onOpen}
        className="relative flex-1 px-5 pb-3 pt-4 text-left"
      >
        <h3 className="font-display text-[15px] font-semibold tracking-[-0.005em] text-text-primary">
          {game.name}
        </h3>
        <div className="mt-1 truncate font-mono text-[10.5px] uppercase tracking-[0.16em] text-text-muted">
          {profile.genre.toUpperCase()} · {profile.tweakIds.length} TWEAK
        </div>
      </button>

      {/* Footer — outline Boost & Play */}
      <div
        className="relative border-t px-3 py-3"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <button
          type="button"
          onClick={onOpen}
          disabled={busy}
          className="vlm-outline-pill group/btn flex h-10 w-full items-center justify-center gap-2 rounded-xl font-mono text-[11px] font-bold uppercase tracking-[0.22em]"
        >
          {busy ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-accent-soft" />
          ) : (
            <Play
              className="h-3 w-3 transition-transform duration-200 group-hover/btn:scale-110"
              style={{ color: 'var(--accent-soft)' }}
            />
          )}
          <span className="aurora-text font-bold">Boost &amp; Play</span>
          <ArrowRight
            className="h-3 w-3 opacity-75 transition-transform duration-200 group-hover/btn:translate-x-0.5"
            style={{ color: 'var(--gold-soft)' }}
          />
        </button>
      </div>
    </article>
  );
}

/**
 * Logo-on-gradient — used when headerUrl points at a transparent logo image
 * (wordmark) rather than full banner art. The image is centered inside the
 * 16:9 panel with the same gradient bed + glyph watermark scaffolding as
 * the typographic lettermark, so visually the cards stay in the same
 * family.
 */
function LogoOnGradient({
  profile,
  accent,
  url,
  onError
}: {
  profile: GameProfile;
  accent: string;
  url: string;
  onError: () => void;
}) {
  return (
    <div
      className="absolute inset-0 flex items-center justify-center overflow-hidden"
      style={{
        background: `radial-gradient(ellipse at 30% 20%, #${accent}55 0%, transparent 60%), radial-gradient(ellipse at 70% 80%, #d4d4d433 0%, transparent 55%), linear-gradient(135deg, #1a1024 0%, #0e0911 100%)`
      }}
    >
      {/* Glyph watermark behind the wordmark */}
      <div
        className="absolute -right-4 -top-4 opacity-15"
        style={{ color: `#${accent}` }}
      >
        <GameIcon profileId={profile.id} size={140} />
      </div>
      {/* The actual wordmark image */}
      <img
        src={url}
        alt=""
        className="relative z-10 max-h-[68%] max-w-[78%] select-none object-contain transition-transform duration-700 group-hover:scale-[1.04]"
        style={{ filter: 'drop-shadow(0 6px 18px rgba(0,0,0,0.55))' }}
        onError={onError}
        referrerPolicy="no-referrer"
      />
    </div>
  );
}

/**
 * Typographic lettermark — fallback when no headerUrl is available. The
 * design dispatches per-game so each card has its own visual personality
 * built from pure typography + original geometric ornaments.
 *
 * No copyrighted assets. Game names used in nominative fair use to identify
 * which game's tweak profile the card represents — exactly the same usage
 * any third-party launcher (GOG Galaxy, Heroic, Playnite) makes of game
 * names.
 */
function Lettermark({
  profile,
  accent
}: {
  profile: GameProfile;
  accent: string;
}) {
  switch (profile.id) {
    case 'valorant':
      return <ValorantMark accent={accent} />;
    case 'lol':
      return <LolMark accent={accent} />;
    case 'fortnite':
      return <FortniteMark accent={accent} />;
    case 'warzone':
      return <WarzoneMark accent={accent} />;
    case 'overwatch2':
      return <OverwatchMark accent={accent} />;
    case 'roblox':
      return <RobloxMark accent={accent} />;
    default:
      return <DefaultMark profile={profile} accent={accent} />;
  }
}

/* ─── Per-game lettermark designs ───────────────────────────────────────── */

function ValorantMark({ accent }: { accent: string }) {
  return (
    <div
      className="absolute inset-0 flex items-center justify-center overflow-hidden"
      style={{
        background: `radial-gradient(ellipse at 25% 30%, #${accent}88 0%, transparent 55%), radial-gradient(ellipse at 80% 110%, #2a0e15 0%, transparent 60%), linear-gradient(135deg, #1a0510 0%, #0c0306 100%)`
      }}
    >
      {/* Diagonal scan line accent */}
      <span
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          background: `linear-gradient(105deg, transparent 48%, #${accent}30 49%, #${accent}80 50%, #${accent}30 51%, transparent 52%)`,
          mixBlendMode: 'screen'
        }}
      />
      {/* Reticle ring corner */}
      <svg
        aria-hidden
        className="pointer-events-none absolute -right-6 -bottom-6 opacity-25"
        width="180"
        height="180"
        viewBox="0 0 100 100"
        fill="none"
        stroke={`#${accent}`}
        strokeWidth="1.2"
      >
        <circle cx="50" cy="50" r="45" />
        <circle cx="50" cy="50" r="30" opacity="0.6" />
        <circle cx="50" cy="50" r="3" fill={`#${accent}`} />
        <path d="M50 5v20M50 75v20M5 50h20M75 50h20" />
      </svg>
      <span
        className="relative z-10 select-none font-display text-[34px] font-extrabold uppercase leading-[0.9] tracking-[0.04em] text-white sm:text-[40px]"
        style={{ textShadow: `0 0 28px #${accent}66, 0 4px 16px rgba(0,0,0,0.6)` }}
      >
        VALORANT
      </span>
    </div>
  );
}

function LolMark({ accent }: { accent: string }) {
  return (
    <div
      className="absolute inset-0 flex items-center justify-center overflow-hidden"
      style={{
        background: `radial-gradient(ellipse at 50% 30%, #${accent}55 0%, transparent 55%), radial-gradient(ellipse at 50% 100%, #d4d4d444 0%, transparent 60%), linear-gradient(180deg, #0a1a35 0%, #06040d 100%)`
      }}
    >
      {/* Decorative gold filigree corners */}
      <svg
        aria-hidden
        className="pointer-events-none absolute left-3 top-3 opacity-50"
        width="36"
        height="36"
        viewBox="0 0 24 24"
        fill="none"
        stroke="#d4d4d4"
        strokeWidth="1.2"
        strokeLinecap="round"
      >
        <path d="M2 12V2h10M2 6h6M6 2v6" />
      </svg>
      <svg
        aria-hidden
        className="pointer-events-none absolute right-3 bottom-3 opacity-50"
        width="36"
        height="36"
        viewBox="0 0 24 24"
        fill="none"
        stroke="#d4d4d4"
        strokeWidth="1.2"
        strokeLinecap="round"
      >
        <path d="M22 12v10H12M22 18h-6M18 22v-6" />
      </svg>
      <div className="relative z-10 flex flex-col items-center px-4 text-center leading-[0.95]">
        <span
          className="font-display text-[10px] font-medium uppercase tracking-[0.42em]"
          style={{ color: '#d4d4d4' }}
        >
          League of
        </span>
        <span
          className="mt-1 font-display text-[30px] font-extrabold uppercase tracking-[0.04em] text-white sm:text-[36px]"
          style={{
            textShadow:
              '0 0 24px rgba(255, 255, 255, 0.45), 0 4px 14px rgba(0,0,0,0.55)'
          }}
        >
          Legends
        </span>
      </div>
    </div>
  );
}

function FortniteMark({ accent }: { accent: string }) {
  return (
    <div
      className="absolute inset-0 flex items-center justify-center overflow-hidden"
      style={{
        background: `radial-gradient(ellipse at 30% 20%, #${accent}88 0%, transparent 55%), radial-gradient(ellipse at 80% 100%, #ffb52833 0%, transparent 55%), linear-gradient(140deg, #1a1130 0%, #08051a 100%)`
      }}
    >
      <svg
        aria-hidden
        className="pointer-events-none absolute -bottom-8 -right-8 opacity-25"
        width="200"
        height="200"
        viewBox="0 0 100 100"
        fill="none"
        stroke={`#${accent}`}
        strokeWidth="0.8"
      >
        <path d="M50 5a45 45 0 1 1 0 90 22 22 0 1 1 0-44 12 12 0 1 0 0-24z" />
        <circle cx="50" cy="50" r="3" fill={`#${accent}`} />
      </svg>
      <span
        className="relative z-10 select-none font-display text-[34px] font-extrabold uppercase tracking-[0.06em] text-white sm:text-[42px]"
        style={{ textShadow: `0 0 28px #${accent}88, 0 4px 16px rgba(0,0,0,0.55)` }}
      >
        FORTNITE
      </span>
    </div>
  );
}

function WarzoneMark({ accent }: { accent: string }) {
  return (
    <div
      className="absolute inset-0 flex items-center justify-center overflow-hidden"
      style={{
        background: `radial-gradient(ellipse at 70% 30%, #${accent}88 0%, transparent 55%), linear-gradient(160deg, #1c0f04 0%, #0a0703 100%)`
      }}
    >
      {/* Stencil-style diagonal bars */}
      <span
        aria-hidden
        className="pointer-events-none absolute inset-0 opacity-15"
        style={{
          backgroundImage:
            'repeating-linear-gradient(110deg, transparent, transparent 18px, rgba(255,255,255,0.4) 19px, transparent 20px)'
        }}
      />
      <div className="relative z-10 flex flex-col items-center px-4 text-center leading-[0.92]">
        <span
          className="font-display text-[9.5px] font-medium uppercase tracking-[0.42em] text-text-secondary"
        >
          Call of Duty
        </span>
        <span
          className="mt-1.5 font-display text-[36px] font-extrabold uppercase tracking-[0.04em] text-white sm:text-[44px]"
          style={{ textShadow: `0 0 24px #${accent}88, 0 4px 14px rgba(0,0,0,0.55)` }}
        >
          WARZONE
        </span>
      </div>
    </div>
  );
}

function OverwatchMark({ accent }: { accent: string }) {
  return (
    <div
      className="absolute inset-0 flex items-center justify-center overflow-hidden"
      style={{
        background: `radial-gradient(ellipse at 50% 50%, #${accent}55 0%, transparent 60%), linear-gradient(165deg, #1f0e04 0%, #08050a 100%)`
      }}
    >
      {/* Hex pattern */}
      <span
        aria-hidden
        className="pointer-events-none absolute inset-0 opacity-10"
        style={{
          backgroundImage:
            'radial-gradient(circle at 1px 1px, rgba(255,255,255,0.6) 1px, transparent 0)',
          backgroundSize: '14px 14px'
        }}
      />
      <div className="relative z-10 flex items-baseline gap-2 px-4 leading-[0.9]">
        <span
          className="font-display text-[28px] font-extrabold uppercase tracking-[0.06em] text-white sm:text-[34px]"
          style={{ textShadow: `0 0 22px #${accent}99, 0 3px 12px rgba(0,0,0,0.55)` }}
        >
          OVERWATCH
        </span>
        <span
          className="font-display text-[42px] font-black leading-none text-white sm:text-[56px]"
          style={{
            background: `linear-gradient(135deg, #${accent}, #ffd966)`,
            WebkitBackgroundClip: 'text',
            backgroundClip: 'text',
            color: 'transparent',
            textShadow: `0 0 28px #${accent}55`
          }}
        >
          2
        </span>
      </div>
    </div>
  );
}

function RobloxMark({ accent }: { accent: string }) {
  return (
    <div
      className="absolute inset-0 flex items-center justify-center overflow-hidden"
      style={{
        background: `radial-gradient(ellipse at 25% 25%, #${accent}77 0%, transparent 55%), linear-gradient(135deg, #1a0a0a 0%, #08040a 100%)`
      }}
    >
      {/* Grid of tiny squares — block motif */}
      <span
        aria-hidden
        className="pointer-events-none absolute inset-0 opacity-10"
        style={{
          backgroundImage:
            'linear-gradient(rgba(255,255,255,0.4) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.4) 1px, transparent 1px)',
          backgroundSize: '22px 22px'
        }}
      />
      <span
        className="relative z-10 select-none font-display text-[36px] font-extrabold uppercase tracking-[0.08em] text-white sm:text-[44px]"
        style={{ textShadow: `0 0 24px #${accent}88, 0 4px 14px rgba(0,0,0,0.55)` }}
      >
        ROBLOX
      </span>
    </div>
  );
}

function DefaultMark({
  profile,
  accent
}: {
  profile: GameProfile;
  accent: string;
}) {
  const wordmark = wordmarkFor(profile);
  return (
    <div
      className="absolute inset-0 flex items-center justify-center overflow-hidden"
      style={{
        background: `radial-gradient(ellipse at 30% 20%, #${accent}55 0%, transparent 60%), radial-gradient(ellipse at 70% 80%, #d4d4d433 0%, transparent 55%), linear-gradient(135deg, #1a1024 0%, #0e0911 100%)`
      }}
    >
      <div
        className="absolute -right-4 -top-4 opacity-15"
        style={{ color: `#${accent}` }}
      >
        <GameIcon profileId={profile.id} size={140} />
      </div>
      <span
        className="relative z-10 select-none px-4 text-center font-display text-[24px] font-bold uppercase leading-[0.95] tracking-[0.04em] text-text-primary sm:text-[28px]"
        style={{ textShadow: '0 4px 18px rgba(0,0,0,0.55)' }}
      >
        {wordmark}
      </span>
    </div>
  );
}

/** Two-line wordmark splits long names so they fit the 16:9 panel cleanly. */
function wordmarkFor(profile: GameProfile): React.ReactNode {
  switch (profile.id) {
    case 'valorant':
      return 'VALORANT';
    case 'fortnite':
      return 'FORTNITE';
    case 'warzone':
      return (
        <>
          CALL OF DUTY
          <br />
          WARZONE
        </>
      );
    case 'overwatch2':
      return (
        <>
          OVERWATCH
          <br />2
        </>
      );
    case 'lol':
      return (
        <>
          LEAGUE OF
          <br />
          LEGENDS
        </>
      );
    case 'roblox':
      return 'ROBLOX';
    default:
      return profile.name.toUpperCase();
  }
}
