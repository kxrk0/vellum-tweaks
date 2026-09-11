export const THEMES = ['graphite', 'paper', 'ink'] as const;
export type ThemeName = (typeof THEMES)[number];

export const DEFAULT_THEME: ThemeName = 'graphite';
export const THEME_STORAGE_KEY = 'vellumcode-theme';

export function isThemeName(value: unknown): value is ThemeName {
  return typeof value === 'string' && (THEMES as readonly string[]).includes(value);
}

/**
 * Runs before first paint, inlined into the document head.
 *
 * Two jobs, and the second is the one that was missing. It records the choice
 * on `data-theme` for anything that wants to read it, and it applies the
 * theme's StyleX class to <html> — which is where the redefined variables have
 * to live, because custom properties inherit downward and `<body>`'s own
 * background is one of them.
 *
 * It is a string rather than a module because it has to execute before React.
 * The class names are interpolated by the caller, which imports them from the
 * compiled stylesheet, so the two can never drift.
 *
 * Written defensively: localStorage throws in a private window, and a theme
 * that cannot be read is not a reason to render nothing.
 */
export function themeBootScript(classByTheme: Record<ThemeName, string>): string {
  return `
(function () {
  var CLASSES = ${JSON.stringify(classByTheme)};
  var name = ${JSON.stringify(DEFAULT_THEME)};
  try {
    var stored = localStorage.getItem(${JSON.stringify(THEME_STORAGE_KEY)});
    if (CLASSES.hasOwnProperty(stored)) name = stored;
  } catch (e) {}
  var root = document.documentElement;
  root.dataset.theme = name;
  // Each theme compiles to two class names. classList throws on a token with
  // a space in it, so they are split before they are handed over.
  //
  // split(' ') rather than a regex ON PURPOSE: this whole function is written
  // inside a TEMPLATE LITERAL, where \s collapses to a bare s. The emitted
  // script was splitting on the letter, which broke the class names in a way
  // that looked like the theme simply not persisting across a reload.
  function toks(s) { return s ? s.split(' ').filter(Boolean) : []; }
  for (var key in CLASSES) {
    var out = toks(CLASSES[key]);
    if (out.length) root.classList.remove.apply(root.classList, out);
  }
  var on = toks(CLASSES[name]);
  if (on.length) root.classList.add.apply(root.classList, on);
})();
`.trim();
}
