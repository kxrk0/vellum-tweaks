import { SITE_URL } from '@shared/brand';

/**
 * Release notes live on the site, not in a panel.
 *
 * The app used to carry a `ChangelogModal`: it fetched the CHANGELOG.md section
 * for the running version out of the main process and rendered it over the
 * transcript. Two things were wrong with that. It could only ever show the
 * notes for the version you are ALREADY running — never the one being offered,
 * which is the one anybody clicking "Release notes" on an update card wants.
 * And it meant the notes had to be shipped, parsed and styled inside the app to
 * say something the site already says better and keeps current.
 *
 * So the link goes out. One place builds the URL because three call sites use
 * it, and `window.open` is already routed to `shell.openExternal` by the
 * window-open handler in main.
 */
export function changelogUrl(version?: string): string {
  const base = `${SITE_URL}/changelog`;
  // A version anchors the page at the right section when the site has one;
  // without it the reader lands at the top, which is also correct.
  return version ? `${base}#v${version.replace(/\./g, '-')}` : base;
}

/** Open the release notes in the user's browser. */
export function openChangelog(version?: string): void {
  window.open(changelogUrl(version), '_blank', 'noopener,noreferrer');
}
