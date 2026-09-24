/**
 * Where a SEARCH block lands in a file.
 *
 * Two facts drive the shape. The first: a SEARCH that occurs twice used to
 * edit the FIRST occurrence and say nothing — `includes` then `replace` — so a
 * model that sent `return a + b;` for the second of two functions rewrote the
 * first. A match is a match only when it is the only one; a second location
 * is an error that names both, so the model adds context instead of guessing.
 *
 * The second: the model's copy of the text and the file's bytes drift in ways
 * that carry no information — trailing spaces, indentation, a tab for four
 * spaces, `\n` written as two characters. Each level below relaxes one of
 * those and nothing else; uniqueness is enforced at every level, and the
 * strictest level that finds anything wins. The old whitespace fallback
 * joined every (i, j) line range of the file — quadratic — and returned the
 * first hit.
 */

export type MatchLevel = 'exact' | 'trailing-ws' | 'trimmed' | 'collapsed-ws' | 'unescaped' | 'block-anchor';

export type SearchMatch =
  | { kind: 'match'; start: number; end: number; level: MatchLevel }
  | { kind: 'ambiguous'; level: MatchLevel; lines: number[] }
  | { kind: 'none' };

const MAX_REPORTED_LOCATIONS = 5;
/** Block-anchor: first and last line equal, at least this share of the middle lines equal. */
const ANCHOR_MIDDLE_MIN_SHARE = 0.5;

type LineNormalizer = (line: string) => string;

const LEVELS: ReadonlyArray<{ level: MatchLevel; norm: LineNormalizer }> = [
  { level: 'trailing-ws', norm: (l) => l.replace(/[ \t]+$/, '') },
  { level: 'trimmed', norm: (l) => l.trim() },
  { level: 'collapsed-ws', norm: (l) => l.trim().replace(/\s+/g, ' ') },
];

/** Character offsets of each line start; the last entry is the text length. */
function lineStarts(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') starts.push(i + 1);
  return starts;
}

function exactOccurrences(haystack: string, needle: string): number[] {
  const hits: number[] = [];
  let from = 0;
  for (;;) {
    const at = haystack.indexOf(needle, from);
    if (at === -1) return hits;
    hits.push(at);
    from = at + Math.max(1, needle.length);
  }
}

function lineOf(starts: number[], offset: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid]! <= offset) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** Windows of `needleLines.length` file lines that equal the needle under `norm`. */
function windowsUnder(hay: string[], needleLines: string[], norm: LineNormalizer): number[] {
  const k = needleLines.length;
  const target = needleLines.map(norm);
  if (target.every((l) => l === '')) return [];
  const out: number[] = [];
  for (let i = 0; i + k <= hay.length; i++) {
    let ok = true;
    for (let j = 0; j < k; j++) {
      if (norm(hay[i + j]!) !== target[j]) { ok = false; break; }
    }
    if (ok) out.push(i);
  }
  return out;
}

function anchorWindows(hay: string[], needleLines: string[]): number[] {
  const k = needleLines.length;
  if (k < 3) return [];
  const first = needleLines[0]!.trim();
  const last = needleLines[k - 1]!.trim();
  if (!first || !last) return [];
  const middle = needleLines.slice(1, k - 1).map((l) => l.trim());
  const out: number[] = [];
  for (let i = 0; i + k <= hay.length; i++) {
    if (hay[i]!.trim() !== first || hay[i + k - 1]!.trim() !== last) continue;
    let same = 0;
    for (let j = 0; j < middle.length; j++) if (hay[i + 1 + j]!.trim() === middle[j]) same++;
    if (middle.length === 0 || same / middle.length >= ANCHOR_MIDDLE_MIN_SHARE) out.push(i);
  }
  return out;
}

function unescapeNeedle(needle: string): string | null {
  if (!/\\[nt"'\\]/.test(needle)) return null;
  const out = needle
    .replace(/\\n/g, '\n')
    .replace(/\\t/g, '\t')
    .replace(/\\"/g, '"')
    .replace(/\\'/g, "'")
    .replace(/\\\\/g, '\\');
  return out === needle ? null : out;
}

function strip(needle: string): string[] {
  const lines = needle.split('\n');
  while (lines.length > 0 && lines[0]!.trim() === '') lines.shift();
  while (lines.length > 0 && lines[lines.length - 1]!.trim() === '') lines.pop();
  return lines;
}

/**
 * `haystack` must already be in `\n` line-ending space (see normalizeEol).
 * Offsets in a match are character offsets into `haystack`; `end` is
 * exclusive and never includes the trailing newline of the last line.
 */
export function findSearchMatch(haystack: string, needle: string): SearchMatch {
  if (needle.trim() === '') return { kind: 'none' };
  const starts = lineStarts(haystack);

  const exact = exactOccurrences(haystack, needle);
  if (exact.length === 1) return { kind: 'match', start: exact[0]!, end: exact[0]! + needle.length, level: 'exact' };
  if (exact.length > 1) {
    return { kind: 'ambiguous', level: 'exact', lines: exact.slice(0, MAX_REPORTED_LOCATIONS).map((o) => lineOf(starts, o) + 1) };
  }

  const hay = haystack.split('\n');
  const attempt = (needleText: string, levelOverride?: MatchLevel): SearchMatch | null => {
    const needleLines = strip(needleText);
    if (needleLines.length === 0) return null;
    const k = needleLines.length;
    const toMatch = (i: number, level: MatchLevel): SearchMatch => ({
      kind: 'match',
      start: starts[i]!,
      end: starts[i + k - 1]! + hay[i + k - 1]!.length,
      level,
    });
    for (const { level, norm } of LEVELS) {
      const ws = windowsUnder(hay, needleLines, norm);
      if (ws.length === 1) return toMatch(ws[0]!, levelOverride ?? level);
      if (ws.length > 1) return { kind: 'ambiguous', level: levelOverride ?? level, lines: ws.slice(0, MAX_REPORTED_LOCATIONS).map((i) => i + 1) };
    }
    const anchors = anchorWindows(hay, needleLines);
    if (anchors.length === 1) return toMatch(anchors[0]!, levelOverride ?? 'block-anchor');
    if (anchors.length > 1) return { kind: 'ambiguous', level: levelOverride ?? 'block-anchor', lines: anchors.slice(0, MAX_REPORTED_LOCATIONS).map((i) => i + 1) };
    return null;
  };

  const direct = attempt(needle);
  if (direct) return direct;
  const unescaped = unescapeNeedle(needle);
  if (unescaped) {
    const un = exactOccurrences(haystack, unescaped);
    if (un.length === 1) return { kind: 'match', start: un[0]!, end: un[0]! + unescaped.length, level: 'unescaped' };
    if (un.length > 1) {
      return { kind: 'ambiguous', level: 'unescaped', lines: un.slice(0, MAX_REPORTED_LOCATIONS).map((o) => lineOf(starts, o) + 1) };
    }
    const relaxed = attempt(unescaped, 'unescaped');
    if (relaxed) return relaxed;
  }
  return { kind: 'none' };
}

/**
 * A SEARCH that only matched unescaped carried one layer of escaping too many
 * — `\n` written as two characters — and its REPLACE came out of the same
 * serialisation with the same extra layer, so it gets the same layer taken
 * off. Written as sent, it put the whole replaced function on one line of
 * literal `\n`s: measured 2026-09-24 on gpt-oss:120b (eval `duplicate-block`),
 * 2 of 5 runs, eight syntax errors each, and two more calls to repair it.
 * Any other level writes the REPLACE exactly as sent: an escape inside a
 * REPLACE whose SEARCH matched as written is the author's own.
 */
export function applySearchMatch(
  haystack: string,
  match: Extract<SearchMatch, { kind: 'match' }>,
  replacement: string
): string {
  const text = match.level === 'unescaped' ? unescapeNeedle(replacement) ?? replacement : replacement;
  return haystack.slice(0, match.start) + text + haystack.slice(match.end);
}
