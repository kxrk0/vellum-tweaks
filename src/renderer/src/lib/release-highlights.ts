import type { ReleaseHighlight } from '@/components/updater/UpdateCard';

/**
 * The update card's "What's new" rows, read from the release notes the feed
 * carries (publish-release.mjs writes the version's CHANGELOG.md section into
 * latest.yml as `releaseNotes`). The section ends in an exhaustive list,
 * newest first — `- **area**: what changed` — and its head is what the card
 * shows. Nothing is invented: notes without that list give no rows, and the
 * card says the notes are on the site.
 */

/** The card's panel is a glance, not the changelog; the rest is one click away. */
export const MAX_HIGHLIGHTS = 4;

const LIST_HEADING = /^###\s+Everything in this release\s*$/im;
const ITEM = /^-\s+(?:\*\*[^*]+\*\*:\s*)?(.+?)\s*$/;

export function releaseHighlights(notes: string | undefined): ReleaseHighlight[] {
  if (!notes) return [];
  const at = LIST_HEADING.exec(notes);
  if (!at) return [];
  const labels: string[] = [];
  for (const line of notes.slice(at.index + at[0].length).split(/\r?\n/)) {
    if (/^#{1,3}\s/.test(line)) break;
    const m = ITEM.exec(line);
    if (!m) continue;
    const text = m[1]!.replace(/`/g, '');
    labels.push(text.charAt(0).toUpperCase() + text.slice(1));
    if (labels.length === MAX_HIGHLIGHTS) break;
  }
  return labels.map((label, i) => ({ kind: i === 0 ? 'core' : 'change', label }));
}
