import fs from 'node:fs';
import path from 'node:path';
import { marked } from 'marked';

/**
 * The repository's CHANGELOG.md, read as structured releases.
 *
 * One source of truth: the file the release script already maintains and the
 * app already ships. A second hand-written copy of the release history on the
 * website would be wrong within one release, and there is no way to notice.
 *
 * Read at BUILD time — `/changelog` is a static page. `output: 'standalone'`
 * does not carry the repo's markdown to the server, so a runtime read would
 * work in dev and throw in production.
 */

// `## v0.2.0 — 2026-09-10`. The em dash is what the release script writes; all
// 62 headings in the file match this exactly, and the parser refuses anything
// that does not rather than silently dropping a release.
const HEADING = /^##\s+v(\d+\.\d+\.\d+)\s+—\s+(\d{4}-\d{2}-\d{2})\s*$/;
const SUBHEADING = /^###\s+(.+?)\s*$/;

export type ReleaseKind = 'major' | 'minor' | 'patch';

export interface ReleaseSection {
  title: string;
  /** Rendered markdown — bullets, paragraphs, inline code. */
  html: string;
  /** Top-level bullets, counted before rendering. */
  bullets: number;
  /**
   * The exhaustive list, which the release note deliberately does not lead
   * with. The prose above says what the release was about; this is the record
   * underneath it, and it opens only if someone wants it.
   */
  exhaustive: boolean;
}

export interface Release {
  version: string;
  /** ISO date, as written in the file. */
  date: string;
  /** URL fragment: `v0.2.0` → `v0-2-0`. */
  slug: string;
  kind: ReleaseKind;
  /** Rendered prose that sits above the first `###`, or null when there is none. */
  summaryHtml: string | null;
  /**
   * One unformatted line describing the release, for a list that shows no body.
   * The summary's opening sentence when there is one; otherwise a count of what
   * the release actually contains ("6 features · 5 fixes"), which is a fact the
   * file already holds and beats inventing a headline for a patch.
   */
  summaryLine: string;
  sections: ReleaseSection[];
}

/** How this version differs from the one before it — the gutter's one-word label. */
function classify(version: string, previous: string | undefined): ReleaseKind {
  if (!previous) return 'minor';
  const [major, minor] = version.split('.').map(Number);
  const [prevMajor, prevMinor] = previous.split('.').map(Number);
  if (major !== prevMajor) return 'major';
  if (minor !== prevMinor) return 'minor';
  return 'patch';
}

function render(markdown: string): string {
  // `async: false` is the documented way to get the synchronous string back;
  // without it the type is `string | Promise<string>` and this runs at build.
  return marked.parse(markdown.trim(), { async: false, gfm: true });
}

/** The summary's opening sentence, stripped of markup, for a one-line preview. */
function firstSentence(markdown: string): string | null {
  const plain = markdown
    .trim()
    .split('\n\n')[0]
    ?.replace(/\s+/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
  if (!plain) return null;
  const end = plain.search(/\.\s|\.$/);
  return end === -1 ? plain : plain.slice(0, end + 1);
}

/** "6 features · 5 fixes" — what a release without prose is made of. */
function countLine(sections: ReleaseSection[]): string {
  const parts = sections
    .filter((section) => section.bullets > 0)
    .map((section) => {
      const noun = section.title.toLowerCase();
      // "Features" and "Fixes" are already plural in the file; a count of one
      // should not say "1 fixes". Drop the "es" of a sibilant plural first —
      // stripping a bare "s" from "fixes" leaves "fixe".
      const singular =
        section.bullets === 1 ? noun.replace(/(x|s|z|ch|sh)es$/, '$1').replace(/s$/, '') : noun;
      return `${section.bullets} ${singular}`;
    });
  return parts.length > 0 ? parts.join(' · ') : 'Maintenance release';
}

/**
 * The first release the site shows.
 *
 * Everything before 0.4.0 was the product finding out what it was: sixty-odd
 * entries of renamed surfaces and removed experiments, most of them describing
 * things that are no longer in the app. Publishing that history does not tell
 * a reader what Vellum Code is — it tells them how many times it changed its
 * mind. The file keeps every line; the page starts where the product settled.
 */
const FIRST_PUBLISHED = '0.4.0';

/** `0.4.3` >= `0.4.0`, numerically rather than as a string. */
function atLeast(version: string, floor: string): boolean {
  const a = version.split('.').map(Number);
  const b = floor.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const left = a[i] ?? 0;
    const right = b[i] ?? 0;
    if (left !== right) return left > right;
  }
  return true;
}

let cached: Release[] | null = null;

export function getReleases(): Release[] {
  if (cached) return cached;

  // The site is its own npm project one level under the repo root, and the
  // changelog belongs to the repo.
  const file = path.join(process.cwd(), '..', 'CHANGELOG.md');
  const lines = fs.readFileSync(file, 'utf8').split('\n');

  interface Raw {
    version: string;
    date: string;
    body: string[];
  }
  const raws: Raw[] = [];

  for (const line of lines) {
    const heading = HEADING.exec(line);
    if (heading) {
      raws.push({ version: heading[1]!, date: heading[2]!, body: [] });
      continue;
    }
    // Everything before the first version heading is the file's own title.
    raws.at(-1)?.body.push(line);
  }

  if (raws.length === 0) {
    throw new Error(`No releases parsed from ${file} — expected headings like "## v0.2.0 — 2026-09-10".`);
  }

  cached = raws.map((raw, i) => {
    const summaryLines: string[] = [];
    const sections: ReleaseSection[] = [];
    let current: { title: string; lines: string[] } | null = null;

    const close = (open: { title: string; lines: string[] }): void => {
      sections.push({
        title: open.title,
        html: render(open.lines.join('\n')),
        bullets: open.lines.filter((l) => l.startsWith('- ')).length,
        // The generator writes exactly one of these, and it is the record
        // the prose above already summarised. Matched on the title rather
        // than on position, so an older release without one is unaffected.
        exhaustive: /^everything\b/i.test(open.title),
      });
    };

    for (const line of raw.body) {
      const sub = SUBHEADING.exec(line);
      if (sub) {
        if (current) close(current);
        current = { title: sub[1]!, lines: [] };
        continue;
      }
      (current ? current.lines : summaryLines).push(line);
    }
    if (current) close(current);

    const summary = summaryLines.join('\n').trim();

    return {
      version: raw.version,
      date: raw.date,
      slug: `v${raw.version.replace(/\./g, '-')}`,
      // The file is newest-first, so the NEXT entry is the previous release.
      kind: classify(raw.version, raws[i + 1]?.version),
      summaryHtml: summary ? render(summary) : null,
      summaryLine: (summary && firstSentence(summary)) || countLine(sections),
      sections,
    };
  })
    // After the map, not before it: `classify` reads the release BELOW each
    // one, so cutting first would leave 0.4.0 with no predecessor and call a
    // minor release major.
    .filter((release) => atLeast(release.version, FIRST_PUBLISHED));

  if (cached.length === 0) {
    throw new Error(
      `No releases at or above v${FIRST_PUBLISHED} in CHANGELOG.md — the floor is ahead of the file.`
    );
  }

  return cached;
}

/** `2026-09-10` → `Sep 10, 2026`. Fixed to UTC so the build machine's zone cannot shift a date. */
export function formatReleaseDate(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}
