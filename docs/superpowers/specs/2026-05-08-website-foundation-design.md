# Website Foundation Redesign — Velvet Plum + Asymmetric Hero + 3D-Ready Chrome

**Status:** Approved design · 2026-05-08
**Owner:** oguz
**Repo:** `vellumtweaks-web` (sibling of OptimizeToday) — Next.js 16 + React 19 + Tailwind v4
**Implements:** Phase 1 of the website overhaul. Subsequent cycles ship real 3D content, page-by-page migrations, and auth/dashboard polish on top of this foundation.

---

## Why

The current site uses the same Velvet palette as the desktop app: mauve `#b47ad9` + gold `#c9a063` on near-black `#0e0911`. The gold accent muddies the perceived purple-ness — users describe the site as "açık mor" (light purple) when the brand intent is dark, deep, distinctive. The hero is text-only and centered; there's no preview of what the desktop app actually looks like, which is a missed conversion lever.

This redesign establishes a new visual foundation:
- **Velvet Plum palette** — deeper purple base, gold removed, single-family mor→magenta accents.
- **Asymmetric hero** — left-text / right-3D layout that exposes a real product preview above the fold.
- **3D-ready chrome** — hero shell, dimensions, and component boundaries set up for a future R3F-driven floating laptop with Vellum dashboard on its screen. The shell ships in this cycle as a Suspense placeholder; the real 3D scene ships in the next cycle.
- **Editorial ledger footer** — replaces the current minimal footer with a 4-column ledger that reads like a print colophon.
- **Atmospheric refinement** — drift orbs migrate to the new palette, gradient mesh added, gold removed from all atmospheric layers.

Subsequent cycles inherit these tokens. Pricing, Changelog, Login/Signup, Dashboard pages keep working through the migration (CSS custom properties cascade) and will be polished page-by-page after foundation lands.

---

## Scope (Foundation cycle)

**In scope:**
- New design tokens in `app/globals.css` (`:root` block + Tailwind v4 `@theme inline`)
- Aurora gradient migration: `aurora-text`, `aurora-glow`, `aurora-glass` lose gold, gain magenta
- `components/SiteBackground.tsx` — orb palette migration + new third orb + gradient mesh
- `components/DynamicIslandNav.tsx` — palette migration + ambient halo
- `components/Hero.tsx` — asymmetric 12-col layout, left text / right 3D shell slot
- `components/HeroVisual.tsx` — new component, Suspense-wrapped placeholder for 3D content
- `components/Footer.tsx` — editorial ledger overhaul
- `lib/tokens.ts` — programmatic gradient + token strings for JS/TS access

**Explicitly out of scope (deferred):**
- Real R3F + drei + GLTF laptop model + dashboard-on-screen HTML mockup
- Page-by-page migrations: `/pricing`, `/changelog`, `/dashboard`, `/login`, `/signup`, `/forgot-password`, `/reset-password`, `/verify-email*`, `/privacy`, `/terms`
- New illustration set or custom icon library
- Newsletter signup / community link / language toggle in footer
- Lighthouse / Core Web Vitals optimization beyond "don't regress"
- A/B testing harness

Pages outside the home route will visually inherit the new tokens — they may look slightly off until polished in their own cycles, but they will not break.

---

## 1. Color tokens — Velvet Plum

Tek-aile palette: tüm renkler purple→magenta arasında. Gold tamamen kalkar.

```css
:root {
  /* Backgrounds — purple-tinted, deeper than current */
  --bg-base:     #16091c;   /* primary canvas */
  --bg-deep:     #0c0510;   /* deepest layer (footer, hero vignette) */
  --bg-chrome:   #110714;   /* nav, sidebar */
  --bg-surface:  #1f0f28;   /* cards, panels */
  --bg-elevated: #2a1638;   /* hover/active surfaces */

  /* Borders — purple-tinted hairlines */
  --border-subtle:  #2c1a3a;
  --border-default: #43295a;
  --border-strong:  #5d3b78;

  /* Text — neutral with slight warm balance */
  --text-primary:   #f5edf8;
  --text-secondary: #b9a8c5;
  --text-tertiary:  #8a7898;
  --text-muted:     #5d4d6b;

  /* Primary accent — mauve, retained from existing brand */
  --accent:       #b47ad9;
  --accent-soft:  #d4a8eb;
  --accent-deep:  #7c4cb0;

  /* Secondary — magenta replaces gold */
  --magenta:      #d04a8e;
  --magenta-soft: #e676ad;
  --magenta-deep: #a82e6a;

  /* State (warning retains a warm hue but is rarely shown) */
  --success: #6ea671;
  --warning: #d4a05b;
  --danger:  #c95757;
}
```

**Tailwind v4 `@theme inline` block** maps each variable to a utility (`bg-bg-base`, `text-magenta`, `border-accent-deep`, etc.). The full list mirrors the existing pattern in `globals.css` line 41.

**Aurora gradient migration:**
- `aurora-text`: `linear-gradient(135deg, #b47ad9, #c9a063)` → `linear-gradient(135deg, #b47ad9, #d04a8e)`
- `aurora-glow`: same gradient swap, drop-shadow magenta `0 14px 40px -14px rgba(208,74,142,0.55)`
- `aurora-glass`: backdrop-filter blur 14px → 18px, border `rgba(208,74,142,0.18)`

---

## 2. Typography

Existing system (Sora display + Manrope body + JetBrains Mono caps) is retained. Refinements:

- **Hero h1:** size +4px on each breakpoint (44 → 48 mobile, 64 → 72 desktop).
- **Mono caps eyebrow color:** swap `var(--gold-soft)` → `var(--magenta-soft)` site-wide.
- **Aurora-text accent:** display variations may apply italic weight selectively. Foundation does not introduce italic by default; it remains opt-in via class.

No font swaps. No new weights loaded. The existing `@fontsource-variable` imports cover all required weights.

---

## 3. Layout — asymmetric hero (12-column grid)

```
┌─────────────────────────────────────────────────────────────────┐
│  ─── HOŞ GELDİN                                                  │
│  Windows'una zarif bir                                           │
│  yeniden ayar.                          ┌─────────────┐          │
│                                          │             │          │
│  [sub paragraph]                         │  HeroVisual │          │
│                                          │  (3D shell) │          │
│  ─── 01 02 03 numbered steps             │             │          │
│                                          │             │          │
│  [İndir CTA] [Giriş]                     └─────────────┘          │
│                                                                   │
│  v0.15.0 · Windows 11                                             │
└─────────────────────────────────────────────────────────────────┘
```

**Grid spec:**
- Outer container: `grid grid-cols-12 gap-8 max-w-[1280px] mx-auto px-6`
- Left text column: `col-span-12 lg:col-span-7` — eyebrow → h1 → sub → numbered steps → CTAs → version chip
- Right visual column: `col-span-12 lg:col-span-5` — `<HeroVisual>` component, wraps a Suspense fallback
- Vertical alignment: `items-center` on lg+, `items-start` below
- Below `lg`: stacks vertically. 3D visual moves below text (or hides on small mobile — see HeroVisual section).

**Vertical rhythm:** hero section padding `pt-32 pb-24 sm:pt-40 sm:pb-28` retained from existing.

---

## 4. HeroVisual component (foundation placeholder)

```tsx
// components/HeroVisual.tsx
'use client';
import { Suspense } from 'react';

export function HeroVisual() {
  return (
    <div className="relative aspect-[4/3] w-full max-w-[560px] lg:aspect-[5/4]">
      <Suspense fallback={<HeroVisualSkeleton />}>
        {/* Future: <LaptopScene /> from lib/three/laptop-scene.tsx */}
        <HeroVisualPlaceholder />
      </Suspense>
    </div>
  );
}

function HeroVisualSkeleton() {
  // Loading state during the future R3F lazy-load
  return (/* … gradient placeholder with subtle shimmer … */);
}

function HeroVisualPlaceholder() {
  // Foundation cycle ships this. Real <LaptopScene /> replaces it next cycle.
  return (
    <div className="relative h-full w-full overflow-hidden rounded-3xl border border-border-default">
      {/* Gradient backdrop suggesting depth */}
      <div className="absolute inset-0 bg-gradient-to-br from-[var(--bg-elevated)] via-[var(--bg-surface)] to-[var(--bg-deep)]" />
      {/* Glass plate where the laptop will float */}
      <div className="absolute inset-8 rounded-2xl border border-[rgba(180,122,217,0.18)] bg-[rgba(31,15,40,0.6)] backdrop-blur-xl" />
      {/* "Soon" indicator */}
      <div className="absolute bottom-4 right-4 font-mono text-[10px] uppercase tracking-[0.18em] text-text-muted">
        3D · loading next
      </div>
    </div>
  );
}
```

**Dimensions:**
- aspect-ratio: 4/3 mobile, 5/4 desktop
- max-width: 560px (fits the col-span-5 at 1280px container)
- height: ~420-480px desktop, ~320px mobile

**Mobile behavior:**
- Below `md` (<768px): HeroVisual hidden via `hidden md:block` to keep the fold focused on text
- `md` to `lg` (768-1024px): HeroVisual visible but stacks below text (col-span-12)
- `lg+` (1024px+): asymmetric side-by-side (col-span-7 / col-span-5)

The placeholder is purely CSS — no extra deps. The Suspense boundary is in place so the next cycle can drop in the R3F scene without restructuring.

---

## 5. Navbar — DynamicIslandNav v2

The dynamic island pattern (Apple-style fixed pill that shrinks on scroll) is the right pattern. Foundation only updates palette + adds an ambient halo behind the pill.

**Changes to `components/DynamicIslandNav.tsx`:**
- `aurora-glass` blur 14px → 18px (deeper translucency)
- Border color swap: gold-tinted hairline → `rgba(208,74,142,0.18)` magenta hairline
- Download CTA gradient: mauve→gold → mauve→magenta
- New: behind the pill, a `::before` pseudo-element with `box-shadow` halo — `0 0 80px -20px rgba(208,74,142,0.18)` — suggests light from the 3D laptop area
- Brand mark + wordmark colors shift to `--text-primary` (already done) but the BrandMark gradient updates to mauve→magenta

Mobile sheet inherits palette automatically through the `aurora-glass` utility update.

---

## 6. Footer — editorial ledger

Replaces the current minimal footer (`components/Footer.tsx`) with a 4-column editorial layout.

**Structure:**

```
┌──────────────────────────────────────────────────────────────────┐
│  ─── VELLUM TWEAKS · 2026                                         │
│                                                                    │
│  ÜRÜN              KAYNAKLAR        HESAP             KÜNYE       │
│  Özellikler        Changelog        Giriş             v0.15.0     │
│  Fiyatlandırma     Topluluk         Profil            Win 11      │
│  İndir             SSS              Çıkış             Türkçe      │
│                                                                    │
│  ─────────────────────────────────────────                        │
│                                                                    │
│  © Vellum · Yapımcı: oguz · Privacy · Terms                       │
└──────────────────────────────────────────────────────────────────┘
```

**Spec:**
- Container: full-bleed `bg-[var(--bg-deep)]`, padding `pt-20 pb-8 px-6`
- Inner: `max-w-[1280px] mx-auto`
- Top eyebrow: mono caps, `text-magenta-soft`, hairline rule extends right
- Grid: `grid grid-cols-2 lg:grid-cols-4 gap-8` for the 4 category columns
- Column header: mono caps, `text-text-tertiary`, 11px, letter-spacing `0.18em`
- Column items: Manrope, 14px, `text-text-secondary`, hover `text-text-primary`
- Bottom rule: 1px hairline `var(--border-subtle)` separating ledger from copyright bar
- Copyright bar: 12px, `text-text-muted`, mono for version + locale, sans for the rest
- Brand mark in bottom-left: 24px BrandMark + "V" lockup (Sora 32px, aurora-text gradient) — minimal but distinctive

**Content for each column** (configured in the file):
- Ürün: Özellikler (`#features`), Fiyatlandırma (`/pricing`), İndir (`#download`)
- Kaynaklar: Changelog (`/changelog`), Topluluk (placeholder `#`), SSS (placeholder `#`)
- Hesap: Giriş (`/login`), Profil (`/dashboard`), Çıkış (action)
- Künye: version (auto from CHANGELOG), Windows 11, Türkçe (no language toggle yet)

The "Topluluk" and "SSS" links use `#` as placeholder — they're intentionally listed because the IA reads complete; routing comes in a later cycle.

---

## 7. Atmospheric backgrounds (`SiteBackground.tsx`)

The current site has 2 drift orbs (mauve + gold radial gradients) + a grain texture. Foundation refresh:

**Changes:**
- Orb 1 (top-left): mauve `rgba(180,122,217,0.06)` → magenta-mauve blend `rgba(180,122,217,0.07)` (slightly stronger, identical hue)
- Orb 2 (bottom-right): gold `rgba(201,160,99,0.06)` → magenta `rgba(208,74,142,0.07)` (palette migration)
- New Orb 3 (mid-right edge): deep purple `rgba(124,76,176,0.04)`, very large (1800×1200), very low opacity — atmospheric depth
- Grain texture overlay: retained as-is
- New: animated gradient mesh (`@keyframes` 18s ease-in-out infinite) — purple→magenta→deep-purple shifts, very subtle (opacity 0.04), doesn't distract from content

In the hero region specifically, the SiteBackground adds a `::after` darken (rgba(12,5,16,0.25)) so the 3D visual reads as the brightest element on screen.

---

## 8. Motion language

Existing reveal animations (`vlm-rise`, `vlm-rise-1` through `vlm-rise-5`) are retained. Foundation tightens timing:

- Hero stagger: eyebrow (60ms) → h1 (140ms) → sub (220ms) → steps (300ms) → CTAs (380ms) — already in place
- 3D placeholder: idle subtle shimmer, hover slight scale (1.01) — no rotation in foundation (real rotation comes with R3F next cycle)
- Page-load: new `vlm-page-wash` animation — 1.2s ease-out, gradient sweeps from bottom to top once on first paint, tinted purple. Establishes "you've entered a deep place" before content reveals
- Section transitions: respect `prefers-reduced-motion` (current code already does)

No new animations introduced beyond `vlm-page-wash`. No layout-affecting motion.

---

## 9. `lib/tokens.ts` — programmatic access

Some places need design tokens in JS/TS (e.g., gradient strings for inline styles, `BrandMark` gradient computation). Centralize them:

```ts
// lib/tokens.ts
export const TOKENS = {
  bg: {
    base: '#16091c',
    deep: '#0c0510',
    chrome: '#110714',
    surface: '#1f0f28',
    elevated: '#2a1638'
  },
  accent: { soft: '#d4a8eb', primary: '#b47ad9', deep: '#7c4cb0' },
  magenta: { soft: '#e676ad', primary: '#d04a8e', deep: '#a82e6a' }
} as const;

export const GRADIENTS = {
  aurora: 'linear-gradient(135deg, #b47ad9 0%, #d04a8e 100%)',
  auroraSoft: 'linear-gradient(135deg, rgba(180,122,217,0.18), rgba(208,74,142,0.14))',
  surfaceCard: 'linear-gradient(180deg, rgba(31,15,40,0.55) 0%, rgba(22,9,28,1) 100%)'
} as const;
```

Used by: `BrandMark` (lockup gradient), `Hero` step component (hairline), `DynamicIslandNav` (download CTA bg), `Footer` (V lockup), `SiteBackground` (orb interpolation).

---

## 10. File map

**Modify:**
- `app/globals.css` — `:root` token replacements + `@theme inline` updates + aurora utility gradient swaps + `vlm-page-wash` keyframes
- `components/SiteBackground.tsx` — orb palette + new orb + gradient mesh
- `components/DynamicIslandNav.tsx` — palette + ambient halo + CTA gradient
- `components/Hero.tsx` — restructure to 12-col asymmetric, slot HeroVisual on right
- `components/Footer.tsx` — editorial ledger overhaul
- `components/BrandMark.tsx` — gradient stops swap to mauve→magenta

**Create:**
- `components/HeroVisual.tsx` — placeholder + Suspense boundary
- `lib/tokens.ts` — central design tokens

**Delete / unchanged:**
- No deletions
- `components/FeatureGrid.tsx`, `DownloadSection.tsx`, `UserMenu.tsx`, `SessionProvider.tsx`, `auth/*`, `dashboard/*` are unchanged structurally — they pick up new tokens via CSS cascade

---

## 11. Verification

- `npm run build` — Next.js production build clean, no warnings
- `npm run lint` — ESLint clean
- Visual smoke `/` (desktop 1440×900): asymmetric hero renders, 3D placeholder visible right, no gold visible anywhere, footer ledger reads as 4 columns
- Visual smoke `/` (mobile 375×667): hero stacks, 3D hidden, nav pill responsive, footer wraps to 2 columns
- Visual smoke `/pricing`, `/changelog`, `/login`, `/signup`, `/dashboard` (post-auth): pages render with new tokens, no broken layouts. Cosmetic mismatches accepted; structural breakage is a regression.
- Lighthouse mobile: performance ≥ 85, accessibility ≥ 90, no new layout shift on hero
- DevTools color audit: search rendered HTML for `c9a063` (gold hex) — should return zero matches outside `--warning` token

---

## 12. Risk

- **Token cascade impact on un-migrated pages.** Pricing/Changelog/Auth/Dashboard pages currently use the same CSS variables. After migration, those pages will look noticeably different (no more gold, deeper purple). Some places may have hardcoded `#c9a063` in inline styles — those will need a quick audit pass. Fix: grep for `c9a063` and `c9a063` opacity variants across the repo, replace with `var(--magenta)` or remove.
- **`aurora-glass` blur increase (14→18px).** Older browsers without proper `backdrop-filter` support (rare) will show fully translucent glass. Acceptable degradation.
- **3D placeholder mistaken for "broken".** The placeholder includes the "3D · loading next" mono caps text in its corner so users understand it's intentional, not a missing image.
- **Footer ledger column count on tablet.** At `md` (768px+), 4 columns fit; at narrower widths, 2 columns work. The `grid grid-cols-2 lg:grid-cols-4` handles this.

---

## 13. Implementation transition

Once approved, invoke `writing-plans` skill to break this design into ordered, testable implementation steps. The plan covers:
- Token migration (single commit, all callers updated)
- HeroVisual placeholder
- Hero asymmetric restructure
- DynamicIslandNav palette + halo
- SiteBackground orbs + mesh
- Footer ledger
- BrandMark gradient swap
- `lib/tokens.ts` introduction
- Visual verification on home + smoke check on other routes

Each step is self-contained, ships its own commit, and verifies via build + manual visual check.
