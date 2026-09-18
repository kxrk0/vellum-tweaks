import type { MetadataRoute } from 'next';

import { getReleases } from '../lib/changelog';
import { SITE_ORIGIN } from '../lib/site';

/**
 * Two pages, and the newest release is what dates both of them.
 *
 * `lastModified: new Date()` is the usual shortcut and it is a lie every
 * rebuild tells: a crawler is told the page changed because the box was
 * redeployed. The release history is what actually changes this site, so its
 * newest date is the honest answer for the pages that render it.
 */
/** Both legal documents, each in both languages. */
const LEGAL_PAGES = [
  { en: '/privacy', tr: '/tr/privacy' },
  { en: '/terms', tr: '/tr/terms' },
] as const;

export default function sitemap(): MetadataRoute.Sitemap {
  const newest = getReleases()[0]?.date;
  const lastModified = newest ? new Date(newest) : undefined;

  return [
    { url: SITE_ORIGIN, lastModified, changeFrequency: 'weekly', priority: 1 },
    { url: `${SITE_ORIGIN}/changelog`, lastModified, changeFrequency: 'weekly', priority: 0.6 },
    // The legal pages change on their own schedule, which the release history
    // does not describe — so they carry no lastModified rather than a borrowed one.
    // Each is listed with its translation as an alternate, so a crawler serves
    // the Turkish one to a Turkish reader instead of filing it as a duplicate.
    ...LEGAL_PAGES.flatMap(({ en, tr }) => [
      {
        url: `${SITE_ORIGIN}${en}`,
        changeFrequency: 'yearly' as const,
        priority: 0.2,
        alternates: { languages: { en: `${SITE_ORIGIN}${en}`, tr: `${SITE_ORIGIN}${tr}` } },
      },
      {
        url: `${SITE_ORIGIN}${tr}`,
        changeFrequency: 'yearly' as const,
        priority: 0.2,
        alternates: { languages: { en: `${SITE_ORIGIN}${en}`, tr: `${SITE_ORIGIN}${tr}` } },
      },
    ]),
  ];
}
