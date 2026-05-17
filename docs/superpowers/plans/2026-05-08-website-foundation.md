# Website Foundation Redesign — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Migrate vellumtweaks.com to the Velvet Plum palette, restructure the Hero into an asymmetric layout with a 3D-ready placeholder, refresh DynamicIslandNav and SiteBackground to deeper purple, and replace the minimal Footer with an editorial ledger.

**Architecture:** All design tokens live in `app/globals.css` `:root` + Tailwind v4 `@theme inline`. JS-side gradient strings centralized in `lib/tokens.ts`. Each visual component reads tokens through CSS variables, so palette migration cascades automatically. New `HeroVisual` component owns the future 3D scene boundary via `Suspense`.

**Tech Stack:** Next.js 16, React 19, Tailwind CSS v4, lucide-react, next-auth, drizzle-orm. No new runtime dependencies.

**Working directory:** `C:\Users\oguz\Desktop\vellumtweaks-web` (NOT `OptimizeToday`). All `git` and `npm` commands run there.

**Spec:** `docs/superpowers/specs/2026-05-08-website-foundation-design.md` in OptimizeToday repo.

---

## File Map

**Modify:**
- `app/globals.css` — token replacements + aurora utility gradient swaps + `vlm-page-wash` keyframes
- `components/SiteBackground.tsx` — orb palette + new 3rd orb + animated gradient mesh
- `components/DynamicIslandNav.tsx` — palette swap + ambient halo + magenta CTA gradient
- `components/Hero.tsx` — restructure to 12-col asymmetric, slot `<HeroVisual />` on right
- `components/Footer.tsx` — editorial ledger overhaul (4-column grid + bottom bar)
- `components/BrandMark.tsx` — gradient stops swap mauve→gold to mauve→magenta

**Create:**
- `lib/tokens.ts` — TOKENS + GRADIENTS centralized constants
- `components/HeroVisual.tsx` — Suspense placeholder for the future 3D scene

**Verify by:** `npm run build` clean, no `c9a063` (gold hex) in built bundle outside `--warning`, manual visual smoke on `/` and other pages.

---

## Task 1: Foundation tokens — globals.css + lib/tokens.ts

**Files:**
- Modify: `C:\Users\oguz\Desktop\vellumtweaks-web\app\globals.css`
- Create: `C:\Users\oguz\Desktop\vellumtweaks-web\lib\tokens.ts`

This is the foundational commit. All subsequent visual changes inherit from these tokens.

- [ ] **Step 1: Replace `:root` block in `app/globals.css`**

Open `C:\Users\oguz\Desktop\vellumtweaks-web\app\globals.css`. Find the existing `:root { ... }` block (lines 8-38). Replace its body with:

```css
:root {
  /* Backgrounds — purple-tinted, deeper than near-black */
  --bg-base: #16091c;
  --bg-deep: #0c0510;
  --bg-chrome: #110714;
  --bg-surface: #1f0f28;
  --bg-elevated: #2a1638;

  /* Borders — purple-tinted hairlines */
  --border-subtle: #2c1a3a;
  --border-default: #43295a;
  --border-strong: #5d3b78;

  /* Text — neutral with slight warm balance */
  --text-primary: #f5edf8;
  --text-secondary: #b9a8c5;
  --text-tertiary: #8a7898;
  --text-muted: #5d4d6b;

  /* Primary accent — mauve, retained from existing brand */
  --accent: #b47ad9;
  --accent-soft: #d4a8eb;
  --accent-deep: #7c4cb0;

  /* Secondary — magenta replaces gold */
  --magenta: #d04a8e;
  --magenta-soft: #e676ad;
  --magenta-deep: #a82e6a;

  /* State (warning is the only place a warm accent survives) */
  --success: #6ea671;
  --warning: #d4a05b;
  --danger: #c95757;

  --ease-spring: cubic-bezier(0.16, 1, 0.3, 1);
  --ease-out-soft: cubic-bezier(0.22, 1, 0.36, 1);
}
```

The existing `--gold`, `--gold-soft`, `--gold-deep` variables are removed. Anything that referenced them must migrate to `--magenta` family in later tasks.

- [ ] **Step 2: Update `@theme inline` block in same file**

Find the `@theme inline { ... }` block (lines 41-66). Replace gold mappings with magenta. Resulting block:

```css
@theme inline {
  --color-bg-base: var(--bg-base);
  --color-bg-deep: var(--bg-deep);
  --color-bg-chrome: var(--bg-chrome);
  --color-bg-surface: var(--bg-surface);
  --color-bg-elevated: var(--bg-elevated);
  --color-border-subtle: var(--border-subtle);
  --color-border-default: var(--border-default);
  --color-border-strong: var(--border-strong);
  --color-text-primary: var(--text-primary);
  --color-text-secondary: var(--text-secondary);
  --color-text-tertiary: var(--text-tertiary);
  --color-text-muted: var(--text-muted);
  --color-accent: var(--accent);
  --color-accent-soft: var(--accent-soft);
  --color-accent-deep: var(--accent-deep);
  --color-magenta: var(--magenta);
  --color-magenta-soft: var(--magenta-soft);
  --color-magenta-deep: var(--magenta-deep);
  --color-success: var(--success);
  --color-warning: var(--warning);
  --color-danger: var(--danger);
  --font-display: 'Sora Variable', ui-sans-serif, system-ui, sans-serif;
  --font-sans: 'Manrope Variable', ui-sans-serif, system-ui, sans-serif;
  --font-mono: 'JetBrains Mono Variable', ui-monospace, SFMono-Regular, monospace;
}
```

- [ ] **Step 3: Update body radial backgrounds in same file**

Find the `body { ... background-image: ... }` block (lines 73-87). Replace with:

```css
body {
  margin: 0;
  font-family: var(--font-sans);
  font-size: 15px;
  font-weight: 450;
  letter-spacing: -0.005em;
  -webkit-font-smoothing: antialiased;
  text-rendering: optimizeLegibility;
  color: var(--text-primary);
  background-color: var(--bg-base);
  background-image:
    radial-gradient(ellipse 1400px 900px at 0% 0%, rgba(180, 122, 217, 0.07) 0%, transparent 55%),
    radial-gradient(ellipse 1100px 700px at 100% 100%, rgba(208, 74, 142, 0.06) 0%, transparent 55%);
  background-attachment: fixed;
}
```

(Gold radial replaced with magenta. Mauve opacity bumped slightly from 0.08 → 0.07 since the new bg-base is darker.)

- [ ] **Step 4: Migrate aurora utilities in same file**

Find the `.aurora-glow`, `.aurora-text`, `.aurora-glass` blocks (lines 121-154). Replace with:

```css
.aurora-glow {
  background: linear-gradient(135deg, #b47ad9 0%, #d04a8e 100%);
  box-shadow:
    0 0 0 1px rgba(180, 122, 217, 0.22),
    0 6px 20px -10px rgba(180, 122, 217, 0.4),
    0 0 18px -8px rgba(208, 74, 142, 0.3);
  transition: filter 200ms ease-out, box-shadow 280ms ease-out, transform 180ms var(--ease-spring);
}
.aurora-glow:hover {
  filter: brightness(1.06);
  box-shadow:
    0 0 0 1px rgba(180, 122, 217, 0.32),
    0 12px 32px -10px rgba(180, 122, 217, 0.5),
    0 0 24px -6px rgba(208, 74, 142, 0.42);
}

.aurora-text {
  background: linear-gradient(135deg, #b47ad9, #d04a8e);
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
}

.aurora-glass {
  background: linear-gradient(135deg, rgba(37, 21, 50, 0.7) 0%, rgba(25, 14, 36, 0.7) 100%);
  backdrop-filter: blur(18px) saturate(140%);
  -webkit-backdrop-filter: blur(18px) saturate(140%);
  border: 1px solid rgba(255, 255, 255, 0.06);
  box-shadow:
    0 1px 0 0 rgba(255, 255, 255, 0.04) inset,
    0 16px 40px -16px rgba(0, 0, 0, 0.5);
}
```

- [ ] **Step 5: Add `vlm-page-wash` keyframe at end of file**

Append at the very end of `app/globals.css`, after the existing `vlm-halo` keyframes:

```css
/* Page-load wash — runs once on first paint to suggest depth */
@keyframes vlm-page-wash {
  0% {
    opacity: 0;
    transform: translateY(20px);
  }
  100% {
    opacity: 1;
    transform: translateY(0);
  }
}
.vlm-page-wash {
  animation: vlm-page-wash 1.2s var(--ease-out-soft) both;
}
```

- [ ] **Step 6: Create `lib/tokens.ts`**

Create new file `C:\Users\oguz\Desktop\vellumtweaks-web\lib\tokens.ts`:

```ts
/**
 * Centralized design tokens for places that need them in JS/TS — inline
 * style strings, BrandMark gradient computation, dynamic backgrounds.
 *
 * For everything else, use the Tailwind utilities that map to these values
 * (e.g. `bg-bg-base`, `text-magenta-soft`, `border-accent-deep`).
 */

export const TOKENS = {
  bg: {
    base: '#16091c',
    deep: '#0c0510',
    chrome: '#110714',
    surface: '#1f0f28',
    elevated: '#2a1638'
  },
  accent: {
    soft: '#d4a8eb',
    primary: '#b47ad9',
    deep: '#7c4cb0'
  },
  magenta: {
    soft: '#e676ad',
    primary: '#d04a8e',
    deep: '#a82e6a'
  }
} as const;

export const GRADIENTS = {
  /** Mauve → magenta. Used for primary CTAs, brand mark, accent text. */
  aurora: 'linear-gradient(135deg, #b47ad9 0%, #d04a8e 100%)',
  /** Soft glow tint for hover states and ambient halos. */
  auroraSoft:
    'linear-gradient(135deg, rgba(180,122,217,0.18), rgba(208,74,142,0.14))',
  /** Card surface gradient — top translucent purple → solid bg-base. */
  surfaceCard:
    'linear-gradient(180deg, rgba(31,15,40,0.55) 0%, rgba(22,9,28,1) 100%)'
} as const;
```

- [ ] **Step 7: Build verify**

Run from `C:\Users\oguz\Desktop\vellumtweaks-web`:
```bash
npm run build
```
Expected: clean Next.js build, no errors. Some pages may render with subtle visual mismatches (until later tasks touch them) but nothing must crash.

- [ ] **Step 8: Commit**

```bash
git add app/globals.css lib/tokens.ts
git commit -m "feat(theme): Velvet Plum tokens — magenta replaces gold"
```

---

## Task 2: BrandMark gradient swap

**Files:**
- Modify: `C:\Users\oguz\Desktop\vellumtweaks-web\components\BrandMark.tsx`

- [ ] **Step 1: Read current BrandMark**

Open `components/BrandMark.tsx`. The file is small (~1.1KB) and exports a `BrandMark` component that renders a gradient diamond/triangle SVG. Find any inline `linear-gradient` strings or `stop-color` SVG attributes that reference `#c9a063` (gold).

- [ ] **Step 2: Replace gold stops with magenta**

In the file, replace every `#c9a063` literal with `#d04a8e`. Replace every `#a17e44` (gold-deep) with `#a82e6a` (magenta-deep). Replace every `#ddb87e` (gold-soft) with `#e676ad` (magenta-soft).

If the file uses CSS variables (e.g. `var(--gold-soft)`), replace with `var(--magenta-soft)` etc.

The mauve `#b47ad9` references stay unchanged.

- [ ] **Step 3: Build verify**

```bash
npm run build
```
Expected: clean.

- [ ] **Step 4: Commit**

```bash
git add components/BrandMark.tsx
git commit -m "feat(brand): BrandMark gradient mauve→magenta"
```

---

## Task 3: SiteBackground — orb palette + 3rd orb + gradient mesh

**Files:**
- Modify: `C:\Users\oguz\Desktop\vellumtweaks-web\components\SiteBackground.tsx`

- [ ] **Step 1: Read current SiteBackground**

Open `components/SiteBackground.tsx` (~1.7KB). Note the existing structure: 2 absolutely-positioned drift orbs (mauve top-left, gold bottom-right) + a `vlm-grain::after` overlay.

- [ ] **Step 2: Replace orb palette + add third orb + add gradient mesh**

Replace the entire file body with:

```tsx
/**
 * Atmospheric layer rendered behind the entire app via app/layout.tsx.
 * Three slow-drifting radial orbs in the purple→magenta family + a
 * grain texture overlay + an animated gradient mesh that very subtly
 * shifts hue across the long timeline. Pointer-events disabled so it
 * never intercepts clicks.
 */
export function SiteBackground() {
  return (
    <div
      aria-hidden
      className="pointer-events-none fixed inset-0 -z-10 overflow-hidden"
    >
      {/* Orb 1 — mauve, top-left */}
      <div
        className="vlm-drift-1 absolute"
        style={{
          left: '-20%',
          top: '-15%',
          width: '70vw',
          height: '70vw',
          background:
            'radial-gradient(circle at 35% 35%, rgba(180,122,217,0.10) 0%, transparent 60%)',
          filter: 'blur(20px)'
        }}
      />
      {/* Orb 2 — magenta, bottom-right */}
      <div
        className="vlm-drift-2 absolute"
        style={{
          right: '-15%',
          bottom: '-20%',
          width: '65vw',
          height: '65vw',
          background:
            'radial-gradient(circle at 60% 60%, rgba(208,74,142,0.08) 0%, transparent 62%)',
          filter: 'blur(20px)'
        }}
      />
      {/* Orb 3 — deep purple, mid-right edge, atmospheric depth */}
      <div
        className="absolute"
        style={{
          right: '-30%',
          top: '30%',
          width: '90vw',
          height: '60vw',
          background:
            'radial-gradient(ellipse at 60% 50%, rgba(124,76,176,0.05) 0%, transparent 65%)',
          filter: 'blur(24px)'
        }}
      />
      {/* Animated gradient mesh — long timeline, very subtle */}
      <div
        className="absolute inset-0"
        style={{
          background:
            'linear-gradient(135deg, rgba(180,122,217,0.04) 0%, transparent 40%, rgba(208,74,142,0.04) 100%)',
          animation: 'vlm-mesh-shift 18s ease-in-out infinite alternate'
        }}
      />
      {/* Grain overlay */}
      <div className="aurora-grain absolute inset-0" />
    </div>
  );
}
```

- [ ] **Step 3: Add `vlm-mesh-shift` keyframe to globals.css**

The mesh shift animation needs a keyframe definition. Open `app/globals.css` and append at the end:

```css
@keyframes vlm-mesh-shift {
  0% {
    opacity: 0.6;
    transform: translate3d(0, 0, 0);
  }
  100% {
    opacity: 1;
    transform: translate3d(2%, -1%, 0);
  }
}
```

- [ ] **Step 4: Build verify**

```bash
npm run build
```
Expected: clean.

- [ ] **Step 5: Commit**

```bash
git add components/SiteBackground.tsx app/globals.css
git commit -m "feat(bg): SiteBackground orbs to mauve/magenta/deep-purple + mesh"
```

---

## Task 4: DynamicIslandNav — palette + ambient halo + magenta CTA

**Files:**
- Modify: `C:\Users\oguz\Desktop\vellumtweaks-web\components\DynamicIslandNav.tsx`

- [ ] **Step 1: Read current DynamicIslandNav**

Open `components/DynamicIslandNav.tsx` (~5.5KB). The file has a `<header>` containing a centered `<nav>` with `aurora-glass` class, a brand link, NAV items, and a download CTA with `aurora-glow`.

- [ ] **Step 2: Add ambient halo behind the pill**

Inside the `<header>` block, BEFORE the `<nav>` element, add a sibling absolutely-positioned div that renders the magenta halo:

```tsx
{/* Ambient halo — suggests light spilling from the 3D laptop area */}
<div
  aria-hidden
  className="pointer-events-none absolute left-1/2 -translate-x-1/2 transition-[width,opacity] duration-300"
  style={{
    top: scrolled ? '6px' : '14px',
    width: scrolled ? '600px' : '720px',
    height: '60px',
    opacity: scrolled ? 0.5 : 0.8,
    background:
      'radial-gradient(ellipse 50% 100% at 50% 0%, rgba(208,74,142,0.18), transparent 70%)',
    filter: 'blur(20px)'
  }}
/>
```

- [ ] **Step 3: Update download CTA gradient**

Find the download `<Link>` that uses `className="aurora-glow ..."` (around line 100). The class already pulls from globals.css which Task 1 updated, so no inline change needed there. **Verify** the link renders the new mauve→magenta gradient by inspection during `npm run dev` later.

If there's an inline `style={{ background: ... }}` with `#c9a063` anywhere in this file, replace with `#d04a8e`.

- [ ] **Step 4: Build verify**

```bash
npm run build
```
Expected: clean.

- [ ] **Step 5: Commit**

```bash
git add components/DynamicIslandNav.tsx
git commit -m "feat(nav): DynamicIslandNav ambient halo + magenta migration"
```

---

## Task 5: HeroVisual — Suspense placeholder for future 3D

**Files:**
- Create: `C:\Users\oguz\Desktop\vellumtweaks-web\components\HeroVisual.tsx`

- [ ] **Step 1: Create new file**

```tsx
'use client';

import { Suspense } from 'react';

/**
 * Hero visual shell. Foundation cycle ships a static placeholder; the
 * next cycle replaces `<HeroVisualPlaceholder />` with an R3F-driven
 * floating laptop that renders Vellum's Dashboard inside its screen.
 *
 * The Suspense boundary is in place so the future scene can be lazy-
 * loaded without restructuring the consumer.
 */
export function HeroVisual() {
  return (
    <div
      className="relative aspect-[4/3] w-full max-w-[560px] lg:aspect-[5/4]"
      aria-label="Vellum Tweaks önizleme alanı"
    >
      <Suspense fallback={<HeroVisualSkeleton />}>
        <HeroVisualPlaceholder />
      </Suspense>
    </div>
  );
}

function HeroVisualSkeleton() {
  return (
    <div
      className="absolute inset-0 rounded-3xl border border-border-subtle"
      style={{
        background:
          'linear-gradient(135deg, rgba(31,15,40,0.4), rgba(22,9,28,0.7))'
      }}
    />
  );
}

function HeroVisualPlaceholder() {
  return (
    <div className="relative h-full w-full overflow-hidden rounded-3xl border border-border-default">
      {/* Gradient backdrop suggesting depth */}
      <div
        className="absolute inset-0"
        style={{
          background:
            'linear-gradient(135deg, var(--bg-elevated), var(--bg-surface) 45%, var(--bg-deep))'
        }}
      />

      {/* Hairline accent at top */}
      <div
        className="absolute inset-x-12 top-0 h-px"
        style={{
          background:
            'linear-gradient(90deg, transparent, rgba(180,122,217,0.4), rgba(208,74,142,0.4), transparent)'
        }}
      />

      {/* Glass plate where the laptop will float */}
      <div
        className="absolute inset-8 rounded-2xl border"
        style={{
          borderColor: 'rgba(180,122,217,0.18)',
          background: 'rgba(31,15,40,0.55)',
          backdropFilter: 'blur(14px) saturate(140%)',
          WebkitBackdropFilter: 'blur(14px) saturate(140%)',
          boxShadow:
            '0 18px 60px -20px rgba(0,0,0,0.5), inset 0 1px 0 0 rgba(255,255,255,0.04)'
        }}
      />

      {/* Subtle grid pattern hinting at "interface" */}
      <div
        className="absolute inset-12 rounded-xl opacity-30"
        style={{
          backgroundImage:
            'linear-gradient(to right, rgba(180,122,217,0.08) 1px, transparent 1px), linear-gradient(to bottom, rgba(180,122,217,0.08) 1px, transparent 1px)',
          backgroundSize: '32px 32px'
        }}
      />

      {/* Centered brand glyph as visual anchor */}
      <div className="absolute inset-0 grid place-items-center">
        <div
          className="font-display text-[64px] font-semibold tracking-[-0.04em] aurora-text"
          aria-hidden
        >
          V
        </div>
      </div>

      {/* "Soon" indicator — communicates intentionality */}
      <div className="absolute bottom-4 right-5 font-mono text-[9.5px] uppercase tracking-[0.2em] text-text-muted">
        3D · loading next
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Build verify**

```bash
npm run build
```
Expected: clean. The component isn't imported anywhere yet — Task 6 wires it.

- [ ] **Step 3: Commit**

```bash
git add components/HeroVisual.tsx
git commit -m "feat(hero): HeroVisual Suspense placeholder for future R3F scene"
```

---

## Task 6: Hero — asymmetric 12-col restructure

**Files:**
- Modify: `C:\Users\oguz\Desktop\vellumtweaks-web\components\Hero.tsx`

- [ ] **Step 1: Read current Hero**

Open `components/Hero.tsx` (~6.7KB). Current structure: `<section>` wraps a centered `flex flex-col` with eyebrow, h1, sub, numbered steps, CTAs, version chip — all stacked, max-width 760px.

- [ ] **Step 2: Add HeroVisual import**

At the top of `Hero.tsx`, add:
```tsx
import { HeroVisual } from './HeroVisual';
```

- [ ] **Step 3: Replace the inner layout with asymmetric grid**

Replace the existing inner content of the `<section>` (everything inside, but keep the section + vignette/hairline divs at top) with the new asymmetric layout. The existing decorative absolutely-positioned overlays (vignette + top hairline) stay; the inner `<div className="relative mx-auto flex max-w-[760px] flex-col items-center px-6 text-center">` becomes a 12-col grid.

Replace it with:

```tsx
<div className="relative mx-auto grid max-w-[1280px] grid-cols-12 gap-8 px-6">
  {/* Left text column */}
  <div className="col-span-12 flex flex-col items-start text-left lg:col-span-7">
    {/* Mono caps eyebrow with hairlines */}
    <div
      className="vlm-rise vlm-rise-1 mb-7 flex items-center gap-2.5 text-[10.5px] font-semibold uppercase"
      style={{
        fontFamily: 'var(--font-mono)',
        letterSpacing: '0.32em',
        color: 'var(--magenta-soft)'
      }}
    >
      <span aria-hidden className="h-px w-10" style={{ background: 'rgba(208,74,142,0.5)' }} />
      Hoş geldin
    </div>

    {/* Display heading */}
    <h1 className="vlm-rise vlm-rise-2 font-display text-[48px] font-semibold leading-[1.04] tracking-[-0.025em] text-text-primary sm:text-[72px]">
      Windows&apos;una zarif bir
      <br />
      <span className="aurora-text">yeniden ayar</span>.
    </h1>

    {/* Sub */}
    <p className="vlm-rise vlm-rise-3 mt-6 max-w-2xl text-[15.5px] leading-relaxed text-text-secondary sm:text-[17px]">
      Telemetri ve şişkinlikten arındır. Oyun gecikmesini düşür. Tek hesap altında
      lisansını cihazına bağlar, profilleri senkronize tutar — her tweak geri alınabilir.
    </p>

    {/* Numbered step strip */}
    <ol className="vlm-rise vlm-rise-4 mt-12 grid w-full max-w-[640px] grid-cols-1 gap-3 sm:grid-cols-3">
      <Step
        n="01"
        title="Hesabınla bağlan"
        body="Tarayıcıda saniyeler içinde."
      />
      <Step
        n="02"
        title="Profili seç"
        body="Gaming, verim, gizlilik."
      />
      <Step
        n="03"
        title="Sistemini güçlendir"
        body="Tüm değişiklikler geri alınabilir."
      />
    </ol>

    {/* CTAs */}
    <div className="vlm-rise vlm-rise-5 mt-10 flex flex-wrap items-center gap-3">
      <Link
        href="#download"
        className="vlm-cta-sweep group inline-flex h-12 items-center gap-2.5 rounded-2xl px-6 font-display text-[14.5px] font-semibold tracking-tight text-white"
        style={{
          background: 'linear-gradient(135deg, #b47ad9 0%, #d04a8e 100%)',
          boxShadow:
            '0 0 0 1px rgba(180,122,217,0.4), 0 14px 40px -14px rgba(180,122,217,0.55), 0 8px 24px -10px rgba(208,74,142,0.4), inset 0 0 0 1px rgba(255,255,255,0.08)'
        }}
      >
        <Download className="h-4 w-4" />
        <span>Ücretsiz indir</span>
        <ArrowRight className="h-4 w-4 transition-transform duration-300 group-hover:translate-x-0.5" />
      </Link>
      {isSignedIn ? (
        <Link
          href="/dashboard"
          className="inline-flex h-12 items-center gap-2 rounded-2xl border border-border-default bg-bg-surface/60 px-5 text-[14px] font-medium text-text-primary backdrop-blur transition-colors hover:border-border-strong hover:bg-bg-elevated"
        >
          <LayoutDashboard className="h-4 w-4 text-accent-soft" />
          Panele git
        </Link>
      ) : (
        <Link
          href="/login"
          className="inline-flex h-12 items-center gap-2 rounded-2xl border border-border-default bg-bg-surface/60 px-5 text-[14px] font-medium text-text-primary backdrop-blur transition-colors hover:border-border-strong hover:bg-bg-elevated"
        >
          <KeyRound className="h-4 w-4 text-accent-soft" />
          Giriş yap
        </Link>
      )}
    </div>

    {/* Footer chip */}
    <div
      className="vlm-rise vlm-rise-5 mt-12 inline-flex items-center gap-2 rounded-full border px-3 py-1 font-mono text-[10.5px] uppercase tracking-[0.16em]"
      style={{
        borderColor: 'var(--border-subtle)',
        background: 'rgba(20,14,26,0.6)',
        backdropFilter: 'blur(6px)',
        color: 'var(--text-tertiary)'
      }}
    >
      <span
        aria-hidden
        className="h-1.5 w-1.5 rounded-full"
        style={{ background: 'linear-gradient(135deg, #b47ad9, #d04a8e)' }}
      />
      v{VERSION}
      <span className="text-text-muted">·</span>
      <span className="normal-case tracking-normal">Windows 11</span>
    </div>
  </div>

  {/* Right visual column — hidden below md to keep mobile fold focused */}
  <div className="hidden md:col-span-12 md:flex md:items-center md:justify-center lg:col-span-5">
    <HeroVisual />
  </div>
</div>
```

- [ ] **Step 4: Update Step component to use magenta hairline**

In the same file, find the inner `Step` function (currently at the bottom). Update the gradient hairline color:

```tsx
<span
  aria-hidden
  className="h-px flex-1 transition-opacity duration-300 group-hover:opacity-90"
  style={{
    background:
      'linear-gradient(90deg, rgba(208,74,142,0.45), rgba(180,122,217,0))'
  }}
/>
```

(The `n` color was previously `var(--gold-soft)` — replace with `var(--magenta-soft)`.)

- [ ] **Step 5: Build verify**

```bash
npm run build
```
Expected: clean.

- [ ] **Step 6: Commit**

```bash
git add components/Hero.tsx
git commit -m "feat(hero): asymmetric 12-col layout with HeroVisual right column"
```

---

## Task 7: Footer — editorial ledger

**Files:**
- Modify: `C:\Users\oguz\Desktop\vellumtweaks-web\components\Footer.tsx`

- [ ] **Step 1: Read current Footer**

Open `components/Footer.tsx` (~2.6KB). Note its current structure (likely a single-row link list).

- [ ] **Step 2: Replace entire Footer with editorial ledger**

Replace the file with:

```tsx
import Link from 'next/link';
import { BrandMark } from './BrandMark';
import { CHANGELOG } from '@/lib/changelog';

const VERSION = CHANGELOG[0]?.version ?? '0.6.0';

const COLUMNS: Array<{
  heading: string;
  items: Array<{ label: string; href: string; external?: boolean }>;
}> = [
  {
    heading: 'Ürün',
    items: [
      { label: 'Özellikler', href: '/#features' },
      { label: 'Fiyatlandırma', href: '/pricing' },
      { label: 'İndir', href: '/#download' }
    ]
  },
  {
    heading: 'Kaynaklar',
    items: [
      { label: 'Changelog', href: '/changelog' },
      { label: 'Topluluk', href: '#' },
      { label: 'SSS', href: '#' }
    ]
  },
  {
    heading: 'Hesap',
    items: [
      { label: 'Giriş', href: '/login' },
      { label: 'Kayıt ol', href: '/signup' },
      { label: 'Panel', href: '/dashboard' }
    ]
  }
];

export function Footer() {
  return (
    <footer
      className="relative mt-24 border-t border-border-subtle"
      style={{ background: 'var(--bg-deep)' }}
    >
      <div className="mx-auto max-w-[1280px] px-6 pb-8 pt-20">
        {/* Top eyebrow with extending hairline */}
        <div className="mb-12 flex items-center gap-3">
          <span
            className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.32em]"
            style={{ color: 'var(--magenta-soft)' }}
          >
            VELLUM TWEAKS · 2026
          </span>
          <span
            aria-hidden
            className="h-px flex-1"
            style={{
              background:
                'linear-gradient(90deg, rgba(208,74,142,0.4), transparent)'
            }}
          />
        </div>

        <div className="grid grid-cols-2 gap-8 lg:grid-cols-4">
          {COLUMNS.map((col) => (
            <section key={col.heading}>
              <h3 className="mb-3 font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-text-tertiary">
                {col.heading}
              </h3>
              <ul className="flex flex-col gap-2">
                {col.items.map((item) => (
                  <li key={item.label}>
                    <Link
                      href={item.href}
                      className="text-[14px] text-text-secondary transition-colors hover:text-text-primary"
                    >
                      {item.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ))}

          {/* Künye column — version + locale + brand mark stack */}
          <section>
            <h3 className="mb-3 font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-text-tertiary">
              Künye
            </h3>
            <ul className="flex flex-col gap-2 font-mono text-[12.5px] uppercase tracking-[0.14em] text-text-tertiary">
              <li>v{VERSION}</li>
              <li>Windows 11</li>
              <li>Türkçe</li>
            </ul>
          </section>
        </div>

        {/* Brand lockup row */}
        <div className="mt-16 flex items-end justify-between gap-6 border-t border-border-subtle pt-8">
          <div className="flex items-end gap-4">
            <BrandMark size={32} />
            <span
              className="aurora-text font-display text-[40px] font-semibold leading-none tracking-[-0.04em]"
              aria-hidden
            >
              Vellum
            </span>
          </div>
          <div className="flex items-center gap-4 text-[12px] text-text-muted">
            <span>© 2026 Vellum</span>
            <span aria-hidden>·</span>
            <Link href="/privacy" className="hover:text-text-secondary">
              Privacy
            </Link>
            <span aria-hidden>·</span>
            <Link href="/terms" className="hover:text-text-secondary">
              Terms
            </Link>
          </div>
        </div>
      </div>
    </footer>
  );
}
```

- [ ] **Step 3: Build verify**

```bash
npm run build
```
Expected: clean.

- [ ] **Step 4: Commit**

```bash
git add components/Footer.tsx
git commit -m "feat(footer): editorial ledger — 4-column + brand lockup"
```

---

## Task 8: Audit + page-level cleanup

**Files:**
- All component files in `C:\Users\oguz\Desktop\vellumtweaks-web\components\` and `app\`

This task hunts down stragglers: any inline-styled `#c9a063` (gold), `#a17e44` (gold-deep), `#ddb87e` (gold-soft), or `var(--gold*)` references in the codebase that the token migration didn't cascade through.

- [ ] **Step 1: Grep for gold hex literals**

From `C:\Users\oguz\Desktop\vellumtweaks-web`:

```bash
git grep -nE 'c9a063|a17e44|ddb87e' -- ':!*.lock' ':!.next/**'
```

Expected output: a list of files and line numbers. Each occurrence outside `--warning` or `globals.css` is a target.

- [ ] **Step 2: Grep for `--gold*` references**

```bash
git grep -nE '\-\-gold(-soft|-deep)?' -- ':!*.lock' ':!.next/**'
```

Each match needs replacement: `--gold-soft` → `--magenta-soft`, `--gold-deep` → `--magenta-deep`, `--gold` → `--magenta`.

- [ ] **Step 3: Apply replacements**

For each match found in steps 1 and 2, edit the file and replace:
- `#c9a063` → `#d04a8e`
- `#a17e44` → `#a82e6a`
- `#ddb87e` → `#e676ad`
- `rgba(201,160,99,X)` → `rgba(208,74,142,X)` (preserve the alpha X)
- `var(--gold-soft)` → `var(--magenta-soft)`
- `var(--gold-deep)` → `var(--magenta-deep)`
- `var(--gold)` → `var(--magenta)`

If a match is inside a comment that documents the previous color, replace the value in the comment too — keep documentation honest.

- [ ] **Step 4: Build verify**

```bash
npm run build
```
Expected: clean. Re-run the greps from Step 1 + 2 — both must return zero matches except in `app/globals.css` where `--warning: #d4a05b` retains a warm hue (acceptable, it's the warning state, not the brand).

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "fix(theme): purge stray gold references across pages"
```

(Use `-A` here because edits may span any file in the repo.)

---

## Task 9: Visual smoke + ship to production

**Files:**
- None new. This is the deploy phase.

- [ ] **Step 1: Local dev visual smoke**

```bash
npm run dev
```

Open `http://localhost:3000` in a browser:
- Hero: asymmetric layout with text left, HeroVisual placeholder right (lg+)
- Below md: HeroVisual hidden, hero stacks
- Nav pill: ambient halo behind, magenta CTA gradient on Download button
- Footer: 4-column ledger + V lockup
- Background orbs visible, no gold tint anywhere
- Page-load wash subtle but present

Tab through `/pricing`, `/changelog`, `/login`, `/signup`, `/dashboard` (post-auth):
- Pages render without crashes
- Cosmetic mismatches accepted (those are next-cycle work)
- No layout shifts or broken styles

Stop the dev server.

- [ ] **Step 2: Production build**

```bash
npm run build
```

Expected: clean Next.js production build.

- [ ] **Step 3: Deploy**

```bash
python scripts/deploy.py
```

This is the existing vellumtweaks-web deploy script that bundles + uploads + restarts pm2 on the production server.

Expected: ends with `==> Done.` and an HTTP 200 probe at the end.

- [ ] **Step 4: Live smoke**

Open `https://vellumtweaks.com/` in a browser. Verify the same checklist as Step 1, against the live site.

- [ ] **Step 5: Final commit (if any uncommitted state)**

```bash
git status
```

If clean, done. If anything dangling (e.g., screenshot artifacts), commit or discard as appropriate.

---

## Self-review notes

**Spec coverage check:**
- ✅ Color tokens migration (Task 1)
- ✅ Aurora utilities update (Task 1)
- ✅ Typography (no changes — covered in Task 6 indirectly via `--magenta-soft` eyebrow color)
- ✅ Asymmetric hero layout (Task 6)
- ✅ HeroVisual placeholder (Task 5)
- ✅ Navbar palette + ambient halo (Task 4)
- ✅ Footer editorial ledger (Task 7)
- ✅ SiteBackground orbs + 3rd orb + mesh (Task 3)
- ✅ Motion: page-wash keyframe (Task 1)
- ✅ lib/tokens.ts (Task 1)
- ✅ BrandMark gradient swap (Task 2)
- ✅ Audit pass (Task 8)
- ✅ Verification + ship (Task 9)

**Type consistency:**
- `--magenta-soft`, `--magenta`, `--magenta-deep` consistent across globals.css, lib/tokens.ts, all components
- `HeroVisual` exported as named export, imported the same way in Hero.tsx
- `GRADIENTS.aurora` matches the inline gradient string in Hero CTA + DynamicIslandNav

**Placeholder scan:** None found. All steps include exact code or exact commands.
