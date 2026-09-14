/** Where a generated branch name gets cut. Long enough to carry a subject,
 *  short enough that the ref reads in a branch list without wrapping. */
const MAX_SLUG_LENGTH = 40;
/** Below this, keeping the word boundary costs more than it buys — a
 *  three-character branch name says nothing at all. */
const MIN_SLUG_LENGTH = 12;

/**
 * Turn a commit subject into the slug half of a `vellum/<slug>` branch.
 *
 * The cut lands on a word boundary. A raw `slice` produced
 * `vellum/add-dna-config-file-and-test-plan-docume` — a real branch, on a real
 * machine, ending mid-word (user screenshot 2026-09-14). The ref is read by
 * people in a branch list and a pull-request title, and a severed word reads
 * as corruption rather than as brevity.
 */
export function branchSlug(subject: string, fallback = 'change'): string {
  const words = subject
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!words) return fallback;
  if (words.length <= MAX_SLUG_LENGTH) return words;

  const cut = words.slice(0, MAX_SLUG_LENGTH);
  const lastDash = cut.lastIndexOf('-');
  // A single word longer than the budget has no boundary to fall back to; it
  // is cut where the budget ends, which is the one case where a hard cut is
  // the only truthful option.
  if (lastDash < MIN_SLUG_LENGTH) return cut;
  return cut.slice(0, lastDash);
}
