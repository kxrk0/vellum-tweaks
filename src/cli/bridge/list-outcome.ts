/**
 * A list the REPL prints, and whether it was ever read.
 *
 * `vellum doctor` could not tell its own failure from an empty setup until
 * 2026-09-22 — both headless loaders caught everything and returned a zeroed
 * summary, so `mcp 0/0 connected` meant either "nothing configured" or "the
 * loader threw". The REPL's own list commands were never touched, and they
 * make the stronger claim: a count is a number to squint at, `(no recipes)`
 * is a sentence.
 *
 * Four of them were produced by a swallowed throw — `/memory`, `/recipes`,
 * `/agents-list` — or, for `/skills`, by `skillLoader?.list() ?? []`, where a
 * loader that was never built answers the same as a project with no skills.
 * That is the exact bug `vellum chat` shipped with until 2026-09-19. On a
 * host with no Settings panel to go and look at, the command IS the surface.
 *
 * Same field name and reading as `CliMcpSummary.failure`, on purpose: the two
 * halves of this host should not describe the same state two ways.
 */

import { shortReason } from '../sub-commands/doctor-lines';

export interface ListOutcome<T> {
  items: T[];
  /** Why nothing was measured, or null when it was. */
  failure: string | null;
}

/** Everything went fine and there may or may not be anything. */
export function listed<T>(items: T[]): ListOutcome<T> {
  return { items, failure: null };
}

/** Nothing was measured. The items are empty because nobody looked. */
export function listFailed<T>(err: unknown): ListOutcome<T> {
  return { items: [], failure: err instanceof Error ? err.message : String(err) };
}

/**
 * What the command prints in place of its empty line.
 *
 * Deliberately shaped so it cannot be mistaken for `(no recipes)` — the
 * failure has to read as a failure, or this is the same collapse with more
 * words.
 */
export function listFailureNotice(what: string, failure: string): string {
  return `${what} could not be read — ${shortReason(failure)}`;
}
