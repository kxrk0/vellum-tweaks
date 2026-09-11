/**
 * What the update feed currently offers.
 *
 * The version was hardcoded in the old page and went stale the moment a release
 * shipped — a download button advertising a version nobody could download. It
 * is read from the same `latest.yml` the app's updater reads, so the page and
 * the product cannot disagree.
 *
 * Deliberately NOT parsed with a YAML library. The site needs two scalars out
 * of a file this project generates itself; pulling in a parser to read them
 * would be a dependency justified by nothing.
 */

const FEED_ORIGIN = process.env.NEXT_PUBLIC_FEED_ORIGIN ?? 'https://updates.vellumcode.com';

export interface ReleaseInfo {
  version: string;
  /** Installer filename, or null when the feed did not name one. */
  installer: string | null;
  /** Absolute URL to the installer, or null. */
  downloadUrl: string | null;
  /** False when the feed could not be read — the page says so rather than lying. */
  live: boolean;
}

/**
 * The last version this site was built knowing about. It is the answer when the
 * feed is unreachable, and it is honest about being a fallback (`live: false`)
 * so a caller can choose to say "check the releases page" instead of printing a
 * number that may be months old as though it were current.
 */
const FALLBACK: ReleaseInfo = {
  version: '0.2.0',
  installer: null,
  downloadUrl: null,
  live: false,
};

export async function getRelease(): Promise<ReleaseInfo> {
  try {
    const res = await fetch(`${FEED_ORIGIN}/latest.yml`, {
      // The feed sends `no-store`; the SITE still caches it for an hour, since
      // rebuilding the page within seconds of a release is not worth a fetch on
      // every request. An hour is the gap between shipping and the page saying so.
      next: { revalidate: 3600 },
    });
    if (!res.ok) return FALLBACK;

    const text = await res.text();
    const version = /^version:\s*(.+)$/m.exec(text)?.[1]?.trim();
    if (!version) return FALLBACK;

    // `path:` is the installer electron-updater downloads. Quoted or bare.
    const installer = /^path:\s*['"]?(.+?)['"]?\s*$/m.exec(text)?.[1]?.trim() ?? null;

    return {
      version,
      installer,
      downloadUrl: installer ? `${FEED_ORIGIN}/${installer}` : null,
      live: true,
    };
  } catch {
    // DNS, TLS, timeout, or the box being rebuilt. None of them are a reason
    // for the marketing page to fail to render.
    return FALLBACK;
  }
}
