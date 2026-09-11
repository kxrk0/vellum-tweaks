import * as stylex from '@stylexjs/stylex';
import { paperTheme, inkTheme } from './tokens.stylex';
import type { ThemeName } from '../lib/theme';

/**
 * The class each theme compiles to, as a plain string.
 *
 * `createTheme` produces a class that REDEFINES the variables on whatever
 * element wears it. Custom properties inherit downward only, so that element
 * has to be an ancestor of everything that reads them — including `<body>`,
 * whose own background is a token. Putting the class on a div inside body left
 * the page graphite in every theme: the switch worked, the aria state flipped,
 * localStorage updated, and not one colour moved.
 *
 * Extracting the names lets the pre-paint script in <head> apply the right one
 * to <html> before React exists, and lets the provider swap it afterwards —
 * the same mechanism, one owner at a time.
 */
export const THEME_CLASS: Record<ThemeName, string> = {
  // graphite is the base `defineVars` value. It needs no override, and giving
  // it an empty class keeps every caller free of a special case.
  graphite: '',
  paper: stylex.props(paperTheme).className ?? '',
  ink: stylex.props(inkTheme).className ?? '',
};

/** Every theme class, for removing whichever one is currently applied. */
export const ALL_THEME_CLASSES: string[] = Object.values(THEME_CLASS).filter(Boolean);
