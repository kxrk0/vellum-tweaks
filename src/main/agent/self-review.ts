import type { ReviewFinding, SelfReviewResult } from '@shared/types';

/**
 * Self-review — the agent reads its own diff before claiming the turn is
 * done. Auto-verify proves the code compiles and its tests pass; nothing
 * proved the change was the RIGHT change. A cheap second pass over the diff
 * catches the class of mistake a green typecheck hides: a stub left behind, a
 * dropped error path, a debug print, an edit that half-lands the intent.
 *
 * Everything here is pure so the prompt shape and the parser are testable
 * without a provider.
 */

/** Diff bytes handed to the reviewer — beyond this the review adds latency
 *  without adding signal (and a huge diff is a sign the turn needs splitting). */
export const MAX_REVIEW_DIFF_CHARS = 24_000;

export const SELF_REVIEW_SYSTEM = [
  'You review a coding agent\'s OWN uncommitted diff, as a skeptical senior engineer would.',
  'Report only DEFECTS you can see in the diff itself:',
  '  - logic that does not do what the surrounding code implies it should',
  '  - a dropped or swallowed error path, a lost await, an off-by-one',
  '  - leftover scaffolding: TODO, stub, commented-out block, debug print',
  '  - an edit that only half-implements what the rest of the diff sets up',
  '  - a security regression: injection, path traversal, leaked secret',
  'Do NOT report: style, formatting, naming taste, missing tests, or anything',
  'you would have to guess about code outside the diff.',
  'Severity "blocker" = the change is wrong or unsafe as written.',
  'Severity "note" = worth the author knowing, but the change stands.',
  'Answer with JSON only: {"findings":[{"severity":"blocker"|"note","file":"path","line":number|null,"note":"one sentence"}]}',
  'An empty findings array is the correct answer for a clean diff — say so rather than inventing work.'
].join('\n');

export function buildSelfReviewPrompt(diff: string): string {
  const clipped =
    diff.length > MAX_REVIEW_DIFF_CHARS
      ? diff.slice(0, MAX_REVIEW_DIFF_CHARS) + '\n… [diff truncated for review]'
      : diff;
  return `Diff under review:\n\n${clipped}`;
}

function coerceFinding(raw: unknown): ReviewFinding | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const rec = raw as Record<string, unknown>;
  const note = typeof rec['note'] === 'string' ? rec['note'].trim() : '';
  if (!note) return null;
  const severity = rec['severity'] === 'blocker' ? 'blocker' : 'note';
  const file = typeof rec['file'] === 'string' ? rec['file'].trim() : '';
  const lineRaw = rec['line'];
  const line = typeof lineRaw === 'number' && Number.isFinite(lineRaw) && lineRaw > 0
    ? Math.floor(lineRaw)
    : undefined;
  return { severity, file, note, ...(line !== undefined ? { line } : {}) };
}

/**
 * Parse the reviewer's answer. Weak models wrap JSON in prose or fences, so
 * the first `{` … last `}` slice is tried before giving up; an unparseable
 * answer yields no findings (a review that breaks must never block a turn).
 */
export function parseFindings(raw: string): ReviewFinding[] {
  const text = raw.trim();
  if (!text) return [];
  const candidates: string[] = [text];
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start !== -1 && end > start) candidates.push(text.slice(start, end + 1));
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate) as unknown;
      const list = Array.isArray(parsed)
        ? parsed
        : (parsed as Record<string, unknown>)?.['findings'];
      if (!Array.isArray(list)) continue;
      return list.map(coerceFinding).filter((f): f is ReviewFinding => f !== null);
    } catch {
      /* try the next candidate */
    }
  }
  return [];
}

export function blockers(result: SelfReviewResult): ReviewFinding[] {
  return result.findings.filter((f) => f.severity === 'blocker');
}

function location(f: ReviewFinding): string {
  if (!f.file) return '';
  return f.line != null ? `${f.file}:${f.line}` : f.file;
}

/**
 * The message injected back into the turn when the review found blockers.
 * Framed as the agent's own finding, not a user request — it is reviewing
 * work it has already done, and the notes are advisory context alongside.
 */
export function buildFixMessage(result: SelfReviewResult): string {
  const hard = blockers(result);
  if (hard.length === 0) return '';
  const lines = hard.map((f) => {
    const where = location(f);
    return where ? `- ${where} — ${f.note}` : `- ${f.note}`;
  });
  const notes = result.findings.filter((f) => f.severity === 'note');
  const noteBlock = notes.length
    ? '\n\nAlso noted (fix only if it is genuinely wrong):\n' +
      notes.map((f) => (location(f) ? `- ${location(f)} — ${f.note}` : `- ${f.note}`)).join('\n')
    : '';
  return (
    `[self-review] A review of your own diff found ${hard.length} problem${hard.length === 1 ? '' : 's'} ` +
    `that must be fixed before this turn is done:\n\n${lines.join('\n')}${noteBlock}\n\n` +
    'Fix them now. If a finding is wrong, say why in one sentence instead of changing the code.'
  );
}
