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
 * Without it the server renders graphite, the client reads localStorage and
 * corrects itself, and a reader who chose paper watches the page flash dark —
 * the one frame that makes a site feel broken. It is a string rather than a
 * module because it has to execute before React exists.
 *
 * Written defensively: localStorage throws in a private window, and a theme
 * that cannot be read is not a reason to render nothing.
 */
export const THEME_BOOT_SCRIPT = `
(function () {
  try {
    var stored = localStorage.getItem(${JSON.stringify(THEME_STORAGE_KEY)});
    var themes = ${JSON.stringify(THEMES)};
    var name = themes.indexOf(stored) === -1 ? ${JSON.stringify(DEFAULT_THEME)} : stored;
    document.documentElement.dataset.theme = name;
  } catch (e) {
    document.documentElement.dataset.theme = ${JSON.stringify(DEFAULT_THEME)};
  }
})();
`.trim();
