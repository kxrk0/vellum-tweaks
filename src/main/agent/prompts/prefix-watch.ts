import { createHash } from 'node:crypto';

/**
 * Which part of the cacheable prompt half moved.
 *
 * The system prompt is split so the first half is byte-identical for the life
 * of a session and the provider's prefix cache holds across turns.
 * `prefix-stability.test.ts` guards that by inspection — it fails if a
 * per-turn signal is written back into the cacheable builder.
 *
 * The field says the property does not always hold. Reading this machine's
 * audit log, of the four conversations with three or more requests and a
 * recorded `systemSha256`, two had more distinct prefixes than their model and
 * mode changes explain: one had 97 requests on a single model and THREE
 * prefixes, the second appearing seven minutes in with no gap and no switch.
 *
 * The log records the hash of the whole half, so a change was visible and its
 * cause was not. Every one of them costs a full re-read of the prefix — about
 * 6,600 tokens on this harness, against a measured 77% cache-read share — so
 * knowing which part moved is the difference between fixing it and guessing.
 *
 * Hashes, not contents: these parts hold a user's CLAUDE.md, their memory
 * digest and their taste file, and none of that belongs in a log.
 */

export type PartHashes = Record<string, string>;

const digest = (s: string): string => createHash('sha256').update(s).digest('hex').slice(0, 12);

/** One short hash per named part. An absent part hashes as `-`, which is a
 *  value like any other: "the section was not there" is a state the prefix can
 *  move between, and it is the commonest way this happens. */
export function hashParts(parts: Record<string, unknown>): PartHashes {
  const out: PartHashes = {};
  for (const [name, value] of Object.entries(parts)) {
    out[name] =
      value === undefined || value === null || value === ''
        ? '-'
        : digest(typeof value === 'string' ? value : JSON.stringify(value));
  }
  return out;
}

/** The names whose hash differs, in a stable order. Empty when nothing moved. */
export function changedParts(prev: PartHashes, next: PartHashes): string[] {
  const names = new Set([...Object.keys(prev), ...Object.keys(next)]);
  const changed: string[] = [];
  for (const name of [...names].sort()) {
    if (prev[name] !== next[name]) changed.push(name);
  }
  return changed;
}

/**
 * The line to log, or null when the prefix held.
 *
 * Says what moved and what it cost, because a prefix change is not an error —
 * a user editing their CLAUDE.md mid-session should change it — and a line
 * that reads as a failure would be ignored. What makes it worth saying is the
 * bill: the next request re-reads the whole half.
 */
export function describePrefixChange(
  prev: PartHashes | null,
  next: PartHashes,
  approxTokens?: number
): string | null {
  if (!prev) return null;
  const moved = changedParts(prev, next);
  if (moved.length === 0) return null;
  // 'en-US' explicitly: a log line read by a developer and matched by a
  // test must not change shape with the machine's locale (this one is
  // Turkish, where the default groups with a full stop).
  const cost = approxTokens ? ` ~${approxTokens.toLocaleString('en-US')} tokens` : ' the whole half';
  return `[prefix] cacheable half changed: ${moved.join(', ')} — the provider cache for this session starts over (${cost.trim()}).`;
}
