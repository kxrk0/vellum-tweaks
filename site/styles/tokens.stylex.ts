import * as stylex from '@stylexjs/stylex';

/**
 * The site's design tokens — the app's own values, not a marketing skin.
 *
 * The premise of this page is that it speaks the product's visual language:
 * every colour below is lifted from `src/renderer/src/styles/globals.css` and
 * every face from `tailwind.config.mjs`. A visitor who downloads the app should
 * recognise it, and a change to the app's palette should be a change here too.
 *
 * Monochrome is a decision, not an absence (user call 2026-07-05): the accent
 * IS the theme's strongest ink. The three status colours are the only hues in
 * the system and they are reserved for status — a green CTA would be the first
 * thing in the product that means nothing.
 *
 * Defined with `stylex.defineVars` so the values compile to CSS custom
 * properties: the media query below re-declares them for light, and every
 * component reads one name rather than branching on theme itself.
 */

const DARK = {
  base: '#151515',
  surface: '#1A1A1A',
  elevated: '#212121',
  overlay: '#2A2A2A',
  borderFaint: '#222222',
  border: '#2C2C2C',
  borderStrong: '#444444',
  ink: '#E9E7E3',
  inkSecondary: '#ABABA8',
  inkTertiary: '#8A8A88',
  inkMuted: '#5F5F5D',
} as const;

const LIGHT = {
  base: '#ECEAE3',
  surface: '#F2F0EA',
  elevated: '#F7F5F0',
  overlay: '#FFFFFF',
  borderFaint: '#DFDCD3',
  border: '#D2CEC3',
  borderStrong: '#B4AFA2',
  ink: '#1A1916',
  inkSecondary: '#4A4842',
  inkTertiary: '#6E6B63',
  inkMuted: '#948F86',
} as const;

export const colors = stylex.defineVars({
  /** The page itself — the darkest surface, and never #000. */
  base: { default: DARK.base, '@media (prefers-color-scheme: light)': LIGHT.base },
  surface: { default: DARK.surface, '@media (prefers-color-scheme: light)': LIGHT.surface },
  elevated: { default: DARK.elevated, '@media (prefers-color-scheme: light)': LIGHT.elevated },
  overlay: { default: DARK.overlay, '@media (prefers-color-scheme: light)': LIGHT.overlay },

  borderFaint: { default: DARK.borderFaint, '@media (prefers-color-scheme: light)': LIGHT.borderFaint },
  border: { default: DARK.border, '@media (prefers-color-scheme: light)': LIGHT.border },
  borderStrong: { default: DARK.borderStrong, '@media (prefers-color-scheme: light)': LIGHT.borderStrong },

  /** The strongest ink. This is also the accent — see the note above. */
  ink: { default: DARK.ink, '@media (prefers-color-scheme: light)': LIGHT.ink },
  inkSecondary: { default: DARK.inkSecondary, '@media (prefers-color-scheme: light)': LIGHT.inkSecondary },
  inkTertiary: { default: DARK.inkTertiary, '@media (prefers-color-scheme: light)': LIGHT.inkTertiary },
  /** Decorative only — 2.8:1 in dark. Never carries meaning. */
  inkMuted: { default: DARK.inkMuted, '@media (prefers-color-scheme: light)': LIGHT.inkMuted },

  /** Status, and status only. */
  success: { default: '#86AD95', '@media (prefers-color-scheme: light)': '#4A7A5C' },
  warning: { default: '#CDAD72', '@media (prefers-color-scheme: light)': '#8A6A2C' },
  danger: { default: '#CF7069', '@media (prefers-color-scheme: light)': '#A63D35' },
});

export const fonts = stylex.defineVars({
  sans: "'Geist', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif",
  mono: "'Geist Mono', ui-monospace, 'SF Mono', Menlo, Consolas, monospace",
  /** Italic serif, used for the app's thinking blocks and here for pull quotes. */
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
  section: '96px',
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
