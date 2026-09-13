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

import { getReleases } from './changelog';

const FEED_ORIGIN = process.env.NEXT_PUBLIC_FEED_ORIGIN ?? 'https://updates.vellumcode.com';

export interface ReleaseInfo {
  version: string;
  /** Installer filename, or null when the feed did not name one. */
  installer: string | null;
  /** Absolute URL to the installer, or null. */
  downloadUrl: string | null;
  /** Installer size in bytes, as electron-updater recorded it. */
  sizeBytes: number | null;
  /** ISO timestamp the release was published, or null. */
  publishedAt: string | null;
  /** False when the feed could not be read — the page says so rather than lying. */
  live: boolean;
}

/**
 * The answer when the feed is unreachable: the newest release this build was
 * cut from, read out of the same CHANGELOG.md the /changelog page renders.
 *
 * It was the literal '0.2.0' and it stayed that through four releases, because
 * a hardcoded fallback ages exactly as fast as the thing it stands in for and
 * nothing fails when it does. `live: false` still marks it as a fallback, so a
 * caller can say "check the releases page" rather than treat it as current.
 */
function fallback(): ReleaseInfo {
  return {
    version: getReleases()[0]?.version ?? '0.0.0',
    installer: null,
    downloadUrl: null,
    sizeBytes: null,
    publishedAt: null,
    live: false,
  };
}

export async function getRelease(): Promise<ReleaseInfo> {
  try {
    const res = await fetch(`${FEED_ORIGIN}/latest.yml`, {
      // The feed sends `no-store`; the SITE still caches it for an hour, since
      // rebuilding the page within seconds of a release is not worth a fetch on
      // every request. An hour is the gap between shipping and the page saying so.
      next: { revalidate: 3600 },
    });
    if (!res.ok) return fallback();

    const text = await res.text();
    const version = /^version:\s*(.+)$/m.exec(text)?.[1]?.trim();
    if (!version) return fallback();

    // `path:` is the installer electron-updater downloads. Quoted or bare.
    const installer = /^path:\s*['"]?(.+?)['"]?\s*$/m.exec(text)?.[1]?.trim() ?? null;

    // `size` sits under the `files:` entry and `releaseDate` at the top level.
    // Both are read with the same one-line matchers the version is: two scalars
    // out of a file this project generates itself do not justify a YAML parser.
    const size = /^\s*size:\s*(\d+)\s*$/m.exec(text)?.[1];
    const published = /^releaseDate:\s*'?([^'\r\n]+?)'?\s*$/m.exec(text)?.[1]?.trim();

    return {
      version,
      installer,
      downloadUrl: installer ? `${FEED_ORIGIN}/${installer}` : null,
      sizeBytes: size ? Number(size) : null,
      publishedAt: published ?? null,
      live: true,
    };
  } catch {
    // DNS, TLS, timeout, or the box being rebuilt. None of them are a reason
    // for the marketing page to fail to render.
    return fallback();
  }
}
