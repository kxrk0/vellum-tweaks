/**
 * Plugin theme injector — fetches enabled plugin theme CSS file paths from
 * the main process and injects them as <link> elements into <head>.
 *
 * Called once on renderer boot. Plugin themes are applied globally and will
 * persist until the page reloads.
 */

const PLUGIN_THEME_ATTR = 'data-plugin-theme';

export async function injectPluginThemes(): Promise<void> {
  const api = (window as unknown as { api: { plugins?: { getThemeFiles?: () => Promise<string[]> } } }).api;
  const getThemeFiles = api?.plugins?.getThemeFiles;
  if (typeof getThemeFiles !== 'function') return;

  let paths: string[];
  try {
    paths = await getThemeFiles();
  } catch {
    return;
  }

  // Remove any previously injected plugin theme links (e.g. on hot reload).
  for (const el of document.querySelectorAll(`link[${PLUGIN_THEME_ATTR}]`)) {
    el.remove();
  }

  for (const filePath of paths) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    // Electron serves file:// URIs for local assets. Normalize path separators.
    link.href = `file:///${filePath.replace(/\\/g, '/')}`;
    link.setAttribute(PLUGIN_THEME_ATTR, 'true');
    document.head.appendChild(link);
  }
}
