import { hashLine, type BrainAnchor, type BrainClaim } from './brain-doc';

/**
 * What an anchor is for, twice over.
 *
 * At WRITE time it is a gate. The distiller runs on whatever model the user
 * is working with, and the models this harness actually sees are the
 * open-weights tier — the same ones that type tool calls as prose and send
 * six-character SEARCH markers. A model can claim anything; it cannot claim
 * anything about a line it had to quote. `verifyClaim` reads the line back
 * off disk and drops the claim when the quote does not hold, so a confident
 * invention never reaches the brain.
 *
 * At READ time it is a decay detector. Code moves. A claim whose line moved
 * is re-found by its hash and re-anchored; a claim whose line CHANGED is
 * marked stale rather than silently left to mislead. The vocabulary is the
 * file-state tracker's on purpose: stale means "the bytes moved under us",
 * and a stale claim keeps its text so a refresh knows what to re-derive.
 */

/** How far from the recorded line to look before giving a claim up. */
const REANCHOR_RADIUS = 60;

export type AnchorCheck =
  | { status: 'fresh'; line: number }
  | { status: 'moved'; line: number }
  | { status: 'stale' }
  | { status: 'missing' };

/**
 * Does the anchored line still say what it said?
 *
 * `lines` is the file's current content, split on newlines. A file that no
 * longer exists is `missing` — a different fact from `stale`, because a
 * deleted file invalidates the claim outright while a changed line only
 * means it needs re-deriving.
 */
export function checkAnchor(anchor: BrainAnchor, lines: string[] | null): AnchorCheck {
  if (!lines) return { status: 'missing' };
  const at = lines[anchor.line - 1];
  if (at !== undefined && hashLine(at) === anchor.hash) {
    return { status: 'fresh', line: anchor.line };
  }
  // The line moved: an insertion above shifts every anchor below it, which is
  // the common case and not a decay at all. Search outward from where it was.
  for (let delta = 1; delta <= REANCHOR_RADIUS; delta++) {
    for (const candidate of [anchor.line - 1 - delta, anchor.line - 1 + delta]) {
      if (candidate < 0 || candidate >= lines.length) continue;
      if (hashLine(lines[candidate]!) === anchor.hash) {
        return { status: 'moved', line: candidate + 1 };
      }
    }
  }
  return { status: 'stale' };
}

/**
 * Re-anchor what moved, mark what changed. Returns a NEW claim so a caller
 * can tell whether the document needs writing back.
 */
export function refreshClaim(claim: BrainClaim, lines: string[] | null): BrainClaim {
  if (!claim.anchor) return claim;
  const check = checkAnchor(claim.anchor, lines);
  switch (check.status) {
    case 'fresh':
      return claim.stale ? { ...claim, stale: false } : claim;
    case 'moved':
      return { ...claim, anchor: { ...claim.anchor, line: check.line }, stale: false };
    case 'stale':
    case 'missing':
      return claim.stale ? claim : { ...claim, stale: true };
  }
}

/**
 * How much of a line a partial quote must carry to prove it was read.
 *
 * Long enough that it cannot be assembled from guesswork about a file's
 * subject: twenty-four characters of exact text is a phrase, not a word.
 */
const MIN_PARTIAL_QUOTE = 24;
/** How far off the cited line number may be. Models miscount in long prose. */
const CITE_SLACK = 3;

function squash(s: string): string {
  return s.trim().replace(/\s+/g, ' ');
}

/**
 * The write-time gate: a claim is kept only when the model can show the line
 * it came from.
 *
 * Three levels, strictest first, the same shape as this repo's SEARCH
 * matching (`tools/search-match.ts`): exact trimmed equality, then the cited
 * line CONTAINING the quote, then either of those within a few lines of where
 * the model said. Whatever matches first wins and the anchor is written to
 * the line that actually matched, so staleness keeps working.
 *
 * The relaxation is measured, not generous. With exact-equality only, a
 * distillation over CLAUDE.md and AGENTS.md kept 2 claims out of 12
 * (2026-09-15): on prose a model summarises the paragraph and quotes it
 * loosely, so the gate was rejecting claims that were TRUE and cited
 * correctly. What it must never accept is a claim about a line nobody read —
 * and a 24-character verbatim substring of the right line cannot be produced
 * without having read it.
 */
export function verifyClaim(
  quoted: string,
  path: string,
  line: number,
  lines: string[] | null
): BrainClaim['anchor'] | null {
  if (!lines) return null;
  const needle = squash(quoted);
  if (!needle) return null;

  const accepts = (candidate: string | undefined): boolean => {
    if (candidate === undefined) return false;
    const hay = squash(candidate);
    if (hay === needle) return true;
    return needle.length >= MIN_PARTIAL_QUOTE && hay.includes(needle);
  };

  if (accepts(lines[line - 1])) {
    return { path, line, hash: hashLine(lines[line - 1]!) };
  }
  for (let delta = 1; delta <= CITE_SLACK; delta++) {
    for (const at of [line - 1 - delta, line - 1 + delta]) {
      if (at < 0 || at >= lines.length) continue;
      if (accepts(lines[at])) return { path, line: at + 1, hash: hashLine(lines[at]!) };
    }
  }
  return null;
}
