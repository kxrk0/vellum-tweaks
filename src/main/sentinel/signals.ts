import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { GIT_NETWORK_TIMEOUT_MS } from '../background/pr-task';
import type { SentinelLookable, SentinelSignal } from '@shared/types';

const SKIPPED = Symbol('skipped');
import type { PullRequestWatch } from '../automations/pr-watch';

const execFileAsync = promisify(execFile);

/**
 * What a patrol looks at, worded for the model: the last commits, the open
 * issues, the pull requests whose checks are red, and the TODO-style markers
 * in the tracked files. Each source answers or says it could not — a signed-out
 * gh is "unavailable: issues", never an empty list the model reads as "no
 * issues".
 *
 * Deliberately cheap: git and gh only, every call bounded, nothing that runs
 * the project's own code. Running the test suite on a timer would cost the
 * user a CPU core for an answer the tasks themselves already give.
 */

/** Local git reads one repository; past this it is hung, not slow. */
export const LOCAL_GIT_TIMEOUT_MS = 15_000;
export const COMMITS_SHOWN = 12;
export const ISSUES_SHOWN = 20;
export const MARKERS_SHOWN = 25;
/** Red pull requests asked about per patrol — each is one `gh pr checks`. */
export const PRS_CHECKED = 3;
const MAX_LINE_CHARS = 160;

export interface SignalSources {
  commits(root: string): Promise<string[] | null>;
  issues(root: string): Promise<string[] | null>;
  markers(root: string): Promise<string[] | null>;
  pullRequests: Pick<PullRequestWatch, 'openPullRequests' | 'failingChecks'>;
}


export interface PatrolSignals {
  text: string;
  unavailable: SentinelSignal[];
}

const clip = (line: string): string => (line.length > MAX_LINE_CHARS ? `${line.slice(0, MAX_LINE_CHARS)}…` : line);

export function parseIssueList(stdout: string): string[] {
  let raw: unknown;
  try {
    raw = JSON.parse(stdout);
  } catch {
    return [];
  }
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item) => {
    const o = item as { number?: unknown; title?: unknown; labels?: unknown };
    if (typeof o?.number !== 'number' || typeof o.title !== 'string') return [];
    const labels = Array.isArray(o.labels)
      ? o.labels.flatMap((l) => (typeof (l as { name?: unknown })?.name === 'string' ? [(l as { name: string }).name] : []))
      : [];
    return [clip(`#${o.number} ${o.title.replace(/\s+/g, ' ').trim()}${labels.length ? ` [${labels.join(', ')}]` : ''}`)];
  });
}

const QUOTED_MARKER = /`[^`]*\b(TODO|FIXME|HACK|XXX)\b[^`]*`/;

/** `git grep -n` lines, trimmed to `path:line: text`. */
export function parseMarkers(stdout: string): string[] {
  return stdout
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    // A marker quoted in backticks is a comment ABOUT markers, not one.
    .filter((l) => !QUOTED_MARKER.test(l))
    .slice(0, MARKERS_SHOWN)
    .map((l) => {
      const m = /^(.+?):(\d+):\s*(.*)$/.exec(l);
      return clip(m ? `${m[1]}:${m[2]}: ${m[3]!.trim()}` : l);
    });
}

/**
 * A marker that opens a comment, in a file that is code: prose and tests
 * mention TODO without meaning one (measured on this repository: every
 * plain match was docs, a test fixture, a locale string or this file).
 */
export const MARKER_GREP_ARGS = [
  'grep', '-n', '-I', '-E', '(//|#|/\\*|\\*|<!--|--)[[:space:]]*(TODO|FIXME|HACK|XXX)\\b',
  '--', '.', ':(exclude,glob)**/*.md', ':(exclude,glob)**/*.test.*', ':(exclude,glob)**/*.spec.*',
];

export const gitSignalSources = (pullRequests: SignalSources['pullRequests']): SignalSources => ({
  async commits(root) {
    try {
      const { stdout } = await execFileAsync('git', ['log', `-${COMMITS_SHOWN}`, '--pretty=format:%h %s'], { cwd: root, timeout: LOCAL_GIT_TIMEOUT_MS });
      return stdout.split('\n').map((l) => clip(l.trim())).filter(Boolean);
    } catch {
      return null;
    }
  },
  async issues(root) {
    try {
      const { stdout } = await execFileAsync(
        'gh',
        ['issue', 'list', '--state', 'open', '--json', 'number,title,labels', '--limit', String(ISSUES_SHOWN)],
        { cwd: root, timeout: GIT_NETWORK_TIMEOUT_MS }
      );
      return parseIssueList(stdout);
    } catch {
      return null;
    }
  },
  async markers(root) {
    try {
      const { stdout } = await execFileAsync('git', MARKER_GREP_ARGS, {
        cwd: root,
        timeout: LOCAL_GIT_TIMEOUT_MS,
        maxBuffer: 8 * 1024 * 1024,
      });
      return parseMarkers(stdout);
    } catch (err) {
      // `git grep` exits 1 when nothing matched: an answer, not a failure.
      return (err as { code?: unknown }).code === 1 ? [] : null;
    }
  },
  pullRequests,
});

/** The Marginalia map the model is shown, cut here: it is the one fact about
 *  the project's shape a patrol has, not the place to read it whole. */
export const MAP_SHOWN_CHARS = 4_000;

/**
 * `projectMap` is the project brain's map section (Marginalia) when one has
 * been built — which directory is what. Without it the model proposes work
 * on a repository it has only seen the commit subjects of (a live patrol on
 * this one guessed "five locale files"; there are eleven).
 */
export async function gatherSignals(
  root: string,
  sources: SignalSources,
  projectMap: () => Promise<string>,
  /** The sources the owner lets it read; one left out is never asked (no gh call for it). */
  looksAt: readonly SentinelLookable[] = ['issues', 'checks', 'markers']
): Promise<PatrolSignals> {
  const unavailable: SentinelSignal[] = [];
  const section = (id: SentinelSignal, title: string, lines: string[] | null | typeof SKIPPED, empty: string): string[] => {
    // A source the owner turned off is neither read nor reported as unreadable.
    if (lines === SKIPPED) return [];
    if (lines === null) {
      unavailable.push(id);
      return [];
    }
    return [`## ${title}`, ...(lines.length ? lines.map((l) => `- ${l}`) : [empty]), ''];
  };
  const [map, commits, issues, markers, prs] = await Promise.all([
    projectMap().catch(() => ''),
    sources.commits(root),
    looksAt.includes('issues') ? sources.issues(root) : Promise.resolve(SKIPPED),
    looksAt.includes('markers') ? sources.markers(root) : Promise.resolve(SKIPPED),
    looksAt.includes('checks') ? sources.pullRequests.openPullRequests(root) : Promise.resolve(SKIPPED),
  ]);
  let red: string[] | null | typeof SKIPPED = prs === SKIPPED ? SKIPPED : null;
  if (prs !== null && prs !== SKIPPED) {
    red = [];
    for (const pr of prs.filter((p) => !p.crossRepository).slice(0, PRS_CHECKED)) {
      const failing = await sources.pullRequests.failingChecks(root, pr.number);
      if (failing?.length) red.push(clip(`pr#${pr.number}: ${failing.join(', ')}`));
    }
  }
  const mapText = map.trim();
  const text = [
    ...(mapText ? ['## Project map (Marginalia)', mapText.length > MAP_SHOWN_CHARS ? `${mapText.slice(0, MAP_SHOWN_CHARS)}\n[… cut]` : mapText, ''] : []),
    ...section('commits', 'Recent commits', commits, '(none)'),
    ...section('issues', 'Open issues', issues, '(none)'),
    ...section('checks', 'Pull requests with failing checks', red, '(none)'),
    ...section('markers', 'TODO / FIXME markers', markers, '(none)'),
  ]
    .join('\n')
    .trim();
  return { text, unavailable };
}
