import * as path from 'node:path';
import type { BrainClaim } from './brain-doc';

/**
 * Which of the brain's claims belong in THIS turn.
 *
 * The brain's first design left seams and decisions as files in the workspace
 * and trusted the model to find them. Measured 2026-09-15: it never opened
 * one, and the files it did not read still cost 49% more input tokens than no
 * brain at all — because they sat in `search_files` results, competing with
 * the code they describe. Both halves of that are the same mistake: a memory
 * is not a document you hope gets found.
 *
 * So the claims are delivered, not published. A claim anchored to a file the
 * turn has touched rides in the volatile half; every other claim costs
 * nothing. This is the same shape as path-scoped rules (`rules/loader.ts`
 * with `paths:` frontmatter), which is the mechanism this app already uses to
 * say "this applies here" — the brain earns its place by being specific to
 * where the model is standing, or it does not appear.
 */

/** Never more than this many, however many files the turn touched. */
const MAX_NOTES = 8;

/** Directory of a workspace-relative POSIX path. */
function dirOf(rel: string): string {
  const idx = rel.lastIndexOf('/');
  return idx === -1 ? '' : rel.slice(0, idx);
}

function normalise(rel: string): string {
  return rel.replace(/\\/g, '/').replace(/^\.\//, '');
}

/**
 * Claims whose anchor sits in the working set, exact-file matches before
 * same-directory ones. Stale claims are dropped outright: a claim whose line
 * moved under it is precisely the one that must not be asserted to a model.
 */
export function selectNotes(
  claims: BrainClaim[],
  workingSet: string[],
  limit = MAX_NOTES
): string[] {
  if (claims.length === 0) return [];

  // A turn that has touched nothing yet is the FIRST turn, and that is when a
  // reader is most lost. Returning nothing there was a real hole: measured on
  // a repository with no CLAUDE.md, seventeen good claims were written and
  // not one of them reached the model, because every claim was anchored to a
  // source file and the working set was empty (user run 2026-09-15, the log
  // read `[brain] turn — map` and nothing else). The claims are ordered by
  // the target picker, which ranks by churn and fan-in — so the first few are
  // about the files most likely to come up.
  if (workingSet.length === 0) {
    return claims
      .filter((c) => !c.stale && c.anchor)
      .slice(0, limit)
      .map((c) => `${c.text} (${normalise(c.anchor!.path)}:${c.anchor!.line})`);
  }

  const files = new Set(workingSet.map(normalise));
  const dirs = new Set([...files].map(dirOf).filter(Boolean));

  const exact: string[] = [];
  const nearby: string[] = [];
  for (const claim of claims) {
    if (claim.stale || !claim.anchor) continue;
    const anchored = normalise(claim.anchor.path);
    const line = `${claim.text} (${anchored}:${claim.anchor.line})`;
    if (files.has(anchored)) exact.push(line);
    else if (dirs.has(dirOf(anchored))) nearby.push(line);
  }
  return [...exact, ...nearby].slice(0, limit);
}

/**
 * Project-wide claims — the ones anchored to the documents a maintainer wrote
 * rather than to a source file.
 *
 * These are the seams that no working set can summon, because they are not
 * about one file: "a new IPC channel needs four edits and the type checker
 * catches none of them" is anchored in CLAUDE.md and applies the moment the
 * model touches any of the four. They ride every turn, and they are the
 * smallest, so the ceiling is low and fixed.
 */
export function selectDocNotes(claims: BrainClaim[], docs: string[], limit = 8): string[] {
  const docSet = new Set(docs.map(normalise));
  const out: string[] = [];
  for (const claim of claims) {
    if (claim.stale || !claim.anchor) continue;
    if (!docSet.has(normalise(claim.anchor.path))) continue;
    out.push(`${claim.text} (${path.posix.basename(claim.anchor.path)}:${claim.anchor.line})`);
    if (out.length >= limit) break;
  }
  return out;
}
