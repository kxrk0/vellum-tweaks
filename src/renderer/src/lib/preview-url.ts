/**
 * Path/URL helpers for the live Preview — shared by the tool-call watcher
 * (auto-detected HTML writes) and the /preview slash command (on-demand).
 */

/** Windows/POSIX path → `file:///…` URL, resolving workspace-relative paths
 *  against `root`. Spaces and other unsafe characters are percent-encoded. */
export function toFileUrl(rawPath: string, root: string | null): string {
  let abs = rawPath.replace(/\\/g, '/');
  const isAbsolute = /^[a-zA-Z]:\//.test(abs) || abs.startsWith('/');
  if (!isAbsolute && root) {
    const base = root.replace(/\\/g, '/').replace(/\/+$/, '');
    abs = `${base}/${abs.replace(/^\.?\//, '')}`;
  }
  const withSlash = abs.startsWith('/') ? abs : `/${abs}`;
  return `file://${encodeURI(withSlash)}`;
}

/** Last path segment, for a source label. */
export function basename(p: string): string {
  const parts = p.replace(/\\/g, '/').split('/').filter(Boolean);
  return parts[parts.length - 1] ?? p;
}

/** True when the text looks like an HTML file path rather than a URL —
 *  `.html`/`.htm` and not already an http(s) URL. */
export function looksLikeHtmlPath(raw: string): boolean {
  return /\.html?$/i.test(raw) && !/^https?:\/\//i.test(raw);
}

/**
 * Whether a preview URL is the user's own app — a dev server on this machine
 * or a file the agent wrote. The runtime-issues tray only listens there: a
 * third-party page's console is not ours to fix. Opened on youtube.com, the
 * tray offered "Chrome does not support the Push API in incognito mode" as a
 * fix request for the model (user screenshot 2026-09-02).
 */
export function isOwnAppUrl(url: string): boolean {
  return /^(?:file:|https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|[a-z0-9-]+\.localhost)(?::\d+)?(?:\/|$))/i.test(url);
}
