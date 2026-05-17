/**
 * Bespoke 12-piece icon set for the game library.
 *
 * Every glyph is drawn on a 24×24 viewBox in a uniform line-art language:
 *   - 1.6–2.0px stroke
 *   - rounded line caps + joins
 *   - currentColor for stroke and any fills
 *   - one optional accent fill mass per glyph for visual weight
 *
 * The icons are deliberately *not* logo clones — they are abstract symbols
 * evoking each game's silhouette or signature object. This keeps them safe
 * from trademark issues and unified with the Velvet aesthetic when tinted
 * by a game's accent color.
 */

import type { ReactElement } from 'react';

interface Props {
  profileId: string;
  size?: number;
  className?: string;
}

export function GameIcon({ profileId, size = 24, className }: Props) {
  const Glyph = GLYPHS[profileId] ?? Generic;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden
    >
      <Glyph />
    </svg>
  );
}

/* ─── Per-game glyphs ───────────────────────────────────────────────────── */

// Valorant — concentric reticle with V notch
const Valorant = (): ReactElement => (
  <>
    <circle cx="12" cy="12" r="9" opacity="0.45" />
    <circle cx="12" cy="12" r="5.5" />
    <path d="M7 7l5 7 5-7" />
    <circle cx="12" cy="12" r="0.9" fill="currentColor" stroke="none" />
  </>
);

// Counter-Strike 2 — 4-spike compass / ninja star
const CS2 = (): ReactElement => (
  <>
    <path d="M12 2.5l2 8 8 1.5-8 1.5-2 8-2-8-8-1.5 8-1.5z" />
    <circle cx="12" cy="12" r="1.2" fill="currentColor" stroke="none" />
  </>
);

// Apex Legends — triangular apex with inner peak
const Apex = (): ReactElement => (
  <>
    <path d="M3 19l9-15 9 15z" />
    <path d="M9 19l3-5 3 5" opacity="0.55" />
  </>
);

// Fortnite — storm spiral (eye + curving arm)
const Fortnite = (): ReactElement => (
  <>
    <circle cx="12" cy="12" r="2.2" fill="currentColor" stroke="none" />
    <path d="M12 5a7 7 0 017 7" />
    <path d="M12 19a7 7 0 01-7-7" opacity="0.6" />
    <path d="M19 12a7 7 0 01-3 5.7" opacity="0.4" />
  </>
);

// Warzone — parachute canopy with strings
const Warzone = (): ReactElement => (
  <>
    <path d="M3 11a9 9 0 0118 0" />
    <path d="M3 11l6 4M21 11l-6 4M9 11v4M15 11v4M12 11v4" opacity="0.7" />
    <path d="M9 15h6l-3 5z" fill="currentColor" stroke="none" opacity="0.85" />
  </>
);

// PUBG — frying pan silhouette (iconic loot)
const PUBG = (): ReactElement => (
  <>
    <circle cx="9" cy="13" r="6" />
    <path d="M14.6 9.5l5.4-2.5" />
    <path d="M19.5 7.5L21 5" opacity="0.6" />
    <circle cx="9" cy="13" r="2.6" opacity="0.45" />
  </>
);

// Overwatch 2 — hexagon + diagonal visor slash
const Overwatch = (): ReactElement => (
  <>
    <path d="M12 2.5L21 7v10l-9 4.5L3 17V7z" />
    <path d="M7 11.5l10 1" strokeWidth="2.4" />
  </>
);

// Rainbow Six Siege — bold "6" + rainbow arc
const Rainbow6 = (): ReactElement => (
  <>
    <path d="M5 5a14 14 0 0114 0" opacity="0.55" />
    <path d="M8 8a8 8 0 018 0" opacity="0.35" />
    <circle cx="12" cy="15.5" r="4" />
    <path d="M16 15.5c0-3-2-7-5.5-7" />
  </>
);

// League of Legends — crossed swords
const LeagueOfLegends = (): ReactElement => (
  <>
    <path d="M5 5l9 9" />
    <path d="M3.5 6.5l1.5-1.5 1.5 1.5L5 8z" fill="currentColor" stroke="none" />
    <path d="M19 5l-9 9" />
    <path d="M20.5 6.5L19 5l-1.5 1.5L19 8z" fill="currentColor" stroke="none" />
    <path d="M9 17l3 3 3-3" />
    <path d="M12 14v6" />
  </>
);

// Rocket League — soccer ball with motion-trail wing
const RocketLeague = (): ReactElement => (
  <>
    <circle cx="14" cy="12" r="6.5" />
    <path d="M14 5.5L10 12l4 6.5M7.7 8.5L14 12l6.3-3.5M7.7 15.5L14 12" opacity="0.6" />
    <path d="M3 9c2 1 4 2 5 3M3 12h4M3 15c2-1 4-2 5-3" opacity="0.45" />
  </>
);

// GTA V — bold "V" with star
const GTAV = (): ReactElement => (
  <>
    <path d="M5 5l7 13 7-13" strokeWidth="2.2" />
    <path d="M12 19l1.1-2.5 2.7-.4-2-1.9.5-2.7-2.3 1.4-2.3-1.4.5 2.7-2 1.9 2.7.4z" fill="currentColor" stroke="none" />
  </>
);

// Roblox — tilted cube (isometric block)
const Roblox = (): ReactElement => (
  <>
    <path d="M12 3l8 4.5v9L12 21 4 16.5v-9z" />
    <path d="M12 3v9M12 12l8-4.5M12 12l-8-4.5" opacity="0.55" />
    <rect x="10" y="10.5" width="4" height="3" fill="currentColor" stroke="none" opacity="0.85" />
  </>
);

// Generic fallback — controller silhouette
const Generic = (): ReactElement => (
  <>
    <path d="M7 9h10a4 4 0 014 4v1a3 3 0 01-5.5 1.7L14 14h-4l-1.5 1.7A3 3 0 013 14v-1a4 4 0 014-4z" />
    <circle cx="9" cy="13" r="0.9" fill="currentColor" stroke="none" />
    <circle cx="15" cy="13" r="0.9" fill="currentColor" stroke="none" />
  </>
);

const GLYPHS: Record<string, () => ReactElement> = {
  valorant: Valorant,
  cs2: CS2,
  apex: Apex,
  fortnite: Fortnite,
  warzone: Warzone,
  pubg: PUBG,
  overwatch2: Overwatch,
  rainbow6: Rainbow6,
  lol: LeagueOfLegends,
  rocketleague: RocketLeague,
  gta5: GTAV,
  roblox: Roblox
};
