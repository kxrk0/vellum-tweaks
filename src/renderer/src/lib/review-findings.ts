/**
 * The findings block a review ends with, read back into rows.
 *
 * `/review` and `/review-pr` ask the model to close with one fenced block
 * tagged `findings` (`shared/pr-review-brief.ts`), a finding per line:
 *
 *   [major] src/export.ts:12 — config read twice — cache it
 *
 * The chat draws that block as a card whose rows open the file and carry a
 * fix. A model does not always write the separator it was shown, so a line
 * that does not parse is kept as it came: a finding the card could not read
 * is still the reviewer's words, and dropping it would hide a finding.
 */

export type FindingSeverity = 'blocker' | 'major' | 'minor';

export type FindingRow =
  | {
      kind: 'finding';
      severity: FindingSeverity;
      path: string;
      line: number | null;
      issue: string;
      fix: string;
      /** The line as the model wrote it, for the fix message. */
      raw: string;
    }
  | { kind: 'text'; raw: string };

const SEVERITY = /^\[?(blocker|major|minor)\]?[:\s]+/i;
/** `path:line`, `path:line:col` or a bare path with an extension. */
const LOCATION = /^`?([\w./@-][^\s`:]*\.[\w]+|[\w./@-]+\/[\w./@-]+)(?::(\d+))?(?::\d+)?`?/;
/** An em or en dash, or a spaced hyphen: the separators models reach for. */
const PART = /\s+[—–]\s+|\s+-{1,2}\s+/;

export function parseFindingLine(input: string): FindingRow | null {
  const raw = input.trim().replace(/^[-*]\s+/, '');
  if (!raw) return null;
  const sev = SEVERITY.exec(raw);
  if (!sev) return { kind: 'text', raw };
  const rest = raw.slice(sev[0].length);
  const loc = LOCATION.exec(rest);
  if (!loc) return { kind: 'text', raw };
  const [issue = '', ...fix] = rest
    .slice(loc[0].length)
    .replace(/^\s*[—–:-]*\s*/, '')
    .split(PART);
  if (!issue.trim()) return { kind: 'text', raw };
  return {
    kind: 'finding',
    severity: sev[1]!.toLowerCase() as FindingSeverity,
    path: loc[1]!,
    line: loc[2] ? Number(loc[2]) : null,
    issue: issue.trim(),
    fix: fix.join(' — ').trim(),
    raw,
  };
}

export function parseFindings(source: string): FindingRow[] {
  return source
    .split('\n')
    .map(parseFindingLine)
    .filter((r): r is FindingRow => r !== null);
}

/** `pr=123` in the fence's info string: the review was of a pull request. */
export function findingsPullRequest(meta: string): number | null {
  const m = /\bpr=#?(\d+)\b/.exec(meta);
  return m ? Number(m[1]) : null;
}

/** What the agent is told when the user presses Fix on one or more rows. */
export function buildFindingsFixMessage(rows: readonly Extract<FindingRow, { kind: 'finding' }>[]): string {
  const one = rows.length === 1;
  return [
    one
      ? 'Fix this review finding. Read the file before you change it, then run the project\'s own checks.'
      : 'Fix these review findings. Read each file before you change it, then run the project\'s own checks, and say which you did not fix and why.',
    '',
    ...rows.map((r) => `- ${r.raw}`),
  ].join('\n');
}
