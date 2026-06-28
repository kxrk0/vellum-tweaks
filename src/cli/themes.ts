/**
 * themes — Vellum CLI color tokens (charcoal monokrom + white-only accent).
 *
 * Mirrors the renderer's globals.css palette via ANSI escapes. Ink reads
 * these directly through its `color`/`backgroundColor` props (chalk-style
 * names) and through raw ANSI strings for places we need fine control
 * (e.g. dim italic thinking blocks).
 *
 * Honors `NO_COLOR` env and `--no-color` flag by short-circuiting every
 * helper to identity (pass-through) when `disableColor()` was called.
 */

import { readPrefs } from './bridge/prefs-store';

let colorEnabled = true;

export function disableColor(): void {
  colorEnabled = false;
}

export function isColorEnabled(): boolean {
  return colorEnabled;
}

/**
 * Resolves the active accent color from `~/.vellum/cli/prefs.json`'s
 * `theme` field. Default is the locked Vellum charcoal+white look;
 * `amber` and `mint` flip the accent for power users who want a
 * splash of color (borders/titles stay gray to keep the rest of the
 * monokrom palette intact).
 */
export function accentColor(): 'white' | 'yellow' | 'green' | 'magenta' {
  if (!colorEnabled) return 'white';
  const theme = readPrefs().theme;
  if (theme === 'light' || theme === 'hi-contrast') return 'yellow';
  // Phase 10 will expand to named accents; for now charcoal stays white.
  return 'white';
}

/** Ink-compatible chalk color names — map to Vellum tokens. */
export const Color = {
  /** Pure white — primary text, accents. */
  primary: 'white',
  /** Mid-grey — secondary copy. */
  secondary: 'gray',
  /** Faint — borders, separators. */
  faint: 'gray',
  /** Live activity, busy spinners. */
  accent: 'whiteBright',
  /** Success states (sparingly). */
  success: 'green',
  /** Warnings — modes like ask permission pill. */
  warning: 'yellow',
  /** Danger — yolo mode, destructive prompts. */
  danger: 'red',
} as const;

/** Raw ANSI escape sequences for places Ink color props can't reach. */
export const Ansi = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  italic: '\x1b[3m',
  underline: '\x1b[4m',
  inverse: '\x1b[7m',
  white: '\x1b[97m',
  gray: '\x1b[90m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
} as const;

/** Wrap a string in ANSI codes; returns plain text when color is disabled. */
export function ansi(open: string, text: string, close: string = Ansi.reset): string {
  if (!colorEnabled) return text;
  return open + text + close;
}

export const dim = (s: string): string => ansi(Ansi.dim, s);
export const bold = (s: string): string => ansi(Ansi.bold, s);
export const italic = (s: string): string => ansi(Ansi.italic, s);
export const gray = (s: string): string => ansi(Ansi.gray, s);
export const white = (s: string): string => ansi(Ansi.white, s);
export const success = (s: string): string => ansi(Ansi.green, s);
export const warning = (s: string): string => ansi(Ansi.yellow, s);
export const danger = (s: string): string => ansi(Ansi.red, s);

/**
 * Returns the box-drawing preset name to pass to Ink's `<Box borderStyle>`.
 * Defaults to 'round' (matches the Claude Code screenshot reference); falls
 * back to 'single' (plain `+--+`) when the terminal is detected as
 * UTF-8-incompatible (rough heuristic: Windows codepage not 65001).
 */
/**
 * Returns the width the welcome card / prompt should use. Caps at
 * 120 cols (anything wider feels sloppy), respects a 4-col safety
 * margin so the right border doesn't kiss the terminal edge, and
 * floors at 60 so the layout still fits in cramped windows.
 */
export function preferredCardWidth(): number {
  const cols = process.stdout.columns ?? 84;
  return Math.max(60, Math.min(120, cols - 4));
}

export function preferredBorderStyle(): 'round' | 'single' {
  // Ink chalk handles most cross-platform color quirks, but box-drawing
  // glyphs `╭╮╰╯` need UTF-8. Windows default chcp is 437/850 — those
  // render the glyphs as garbage. We err on the side of plain `+`.
  if (process.platform === 'win32') {
    const cp = process.env['CHCP'] ?? '';
    // VS Code, Windows Terminal, ConEmu all set UTF-8 (65001) automatically.
    // Fall back to 'single' only if we can't detect a UTF-8 codepage.
    const looksUtf8 =
      process.env['WT_SESSION'] !== undefined || // Windows Terminal
      process.env['TERM_PROGRAM'] === 'vscode' ||
      process.env['ConEmuANSI'] === 'ON' ||
      cp.includes('65001');
    return looksUtf8 ? 'round' : 'single';
  }
  return 'round';
}
