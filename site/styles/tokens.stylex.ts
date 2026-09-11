import * as stylex from '@stylexjs/stylex';

/**
 * The site's design tokens — the app's own values, not a marketing skin.
 *
 * The premise of this page is that it speaks the product's visual language:
 * every colour below is lifted from `src/renderer/src/styles/globals.css` and
 * every face from `tailwind.config.mjs`. A visitor who downloads the app should
 * recognise it, and a change to the app's palette is a change here too.
 *
 * Monochrome is a decision, not an absence (user call 2026-07-05): the accent
 * IS the theme's strongest ink, which is why there is no `accent` token — it
 * would only ever alias `ink`. The three status colours are the system's only
 * hues and they are reserved for status. A green CTA would be the first thing
 * in this product that means nothing.
 *
 * Three themes, matching the app's three: graphite (the default), paper, ink.
 * They are `createTheme` rather than `prefers-color-scheme` because the nav
 * carries an explicit switcher — a media query cannot be clicked.
 */

export const colors = stylex.defineVars({
  /** The page itself — the darkest surface, and never #000 outside `ink`. */
  base: '#151515',
  surface: '#1A1A1A',
  elevated: '#212121',
  overlay: '#2A2A2A',

  borderFaint: '#222222',
  border: '#2C2C2C',
  borderStrong: '#444444',

  /** The strongest ink, and therefore the accent. */
  ink: '#E9E7E3',
  inkSecondary: '#ABABA8',
  inkTertiary: '#8A8A88',
  /** Decorative only — 2.8:1 here. Never carries meaning. */
  inkMuted: '#5F5F5D',

  /** Status, and status only. */
  success: '#86AD95',
  warning: '#CDAD72',
  danger: '#CF7069',
});

/** The app's light theme, value for value. */
export const paperTheme = stylex.createTheme(colors, {
  base: '#ECEAE3',
  surface: '#F2F0EA',
  elevated: '#F7F5F0',
  overlay: '#FCFBF7',
  borderFaint: '#DEDBD2',
  border: '#CDC9BE',
  borderStrong: '#ADA899',
  ink: '#1A1916',
  inkSecondary: '#57544C',
  inkTertiary: '#807C72',
  inkMuted: '#A8A498',
  success: '#1F9E86',
  warning: '#9A6A0E',
  danger: '#C40000',
});

/** The app's high-contrast theme. The only place #000 and #fff appear. */
export const inkTheme = stylex.createTheme(colors, {
  base: '#000000',
  surface: '#0A0A0A',
  elevated: '#141414',
  overlay: '#1F1F1F',
  borderFaint: '#3A3A3A',
  border: '#5E5E5E',
  borderStrong: '#8F8F8F',
  ink: '#FFFFFF',
  inkSecondary: '#E6E6E6',
  inkTertiary: '#C4C4C4',
  inkMuted: '#9A9A9A',
  success: '#7FE0C0',
  warning: '#FFD780',
  danger: '#FF9A92',
});

export const fonts = stylex.defineVars({
  sans: "'Geist', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif",
  mono: "'Geist Mono', ui-monospace, 'SF Mono', Menlo, Consolas, monospace",
  /** Italic serif — the app wears it on thinking blocks; the page on quotes. */
  editorial: "'Newsreader', ui-serif, Georgia, serif",
});

/**
 * One spacing scale, honoured. Layout rhythm is a decision the page keeps
 * making, so it gets names rather than numbers scattered through components.
 */
export const space = stylex.defineVars({
  xs: '4px',
  sm: '8px',
  md: '16px',
  lg: '24px',
  xl: '40px',
  xxl: '64px',
  section: '112px',
});

export const radius = stylex.defineVars({
  sm: '6px',
  md: '9px',
  lg: '14px',
  xl: '20px',
  pill: '999px',
});

/** Motion communicates state or it does not happen. */
export const motion = stylex.defineVars({
  fast: '140ms',
  base: '220ms',
  slow: '320ms',
  ease: 'cubic-bezier(0.22, 1, 0.36, 1)',
});

/** The reading measure. The app settled on 720px for prose; the page follows. */
export const layout = stylex.defineVars({
  shell: '1120px',
  prose: '720px',
  navHeight: '56px',
});
