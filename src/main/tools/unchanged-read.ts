/**
 * The read whose answer the model already has.
 *
 * `read_file` is the largest thing this harness sends: 268,815 of the 490,890
 * tool-result characters in this machine's archive, 55%, across 466 calls.
 * Walking those reads pairwise, seventeen asked for a range already read with
 * no write to that path in between — all seventeen inside one `gpt-oss:120b`
 * conversation, thirteen of them the same 3,662-character `script.js`, from
 * one to twenty steps apart. Roughly 40 KB resent for nothing.
 *
 * The interesting part is that this CANNOT be a refusal. Compaction really
 * does take read bodies away — `pruneToolResults` returns `forgottenReads` and
 * the Compactor calls `forgetRead` for exactly this reason — so a re-read is
 * often the model correctly noticing it no longer has the file. Telling it to
 * look above, when there is nothing above, costs a whole turn and then the
 * read anyway.
 *
 * So the question is not "did it already read this" but "does it still have
 * what it read", and `FileStateTracker` answers all of it: `hasBeenRead` goes
 * false the moment the Compactor forgets a body, `hasChangedSince` compares
 * the bytes, `isStale` covers a snapshot restore, and `seenExtent` says how
 * much was shown, so asking for MORE is new information.
 *
 * Two ways out, and both are load-bearing:
 *
 *  - **An explicit range always delivers.** This is the read budget's own
 *    rule — "asking for a range IS the model choosing, and the budget exists
 *    to make it choose, not to overrule it" — applied to the same question, so
 *    the notice can name a way out that is permanent and always works rather
 *    than a promise about next time.
 *  - **It gives up after `MAX_ECHOES`.** A model that did not act on three
 *    notices is not going to act on the fourth, and a dead end costs more than
 *    the duplication it saves. Three notices then the file is 70% cheaper than
 *    thirteen bodies and no worse than today in the case where the notice does
 *    not land.
 */

/** Notices for one path before this gives up and just sends the file. */
export const MAX_ECHOES = 3;

export interface ReadEchoState {
  /** The model still holds this content — false once the Compactor forgot it. */
  hasBeenRead: boolean;
  /** The bytes on disk differ from the snapshot the model was given. */
  changed: boolean;
  /** Something moved the file under us (a snapshot restore marks every path). */
  stale: boolean;
  /** The window the model was actually shown, or null if none. */
  seen: { from: number; to: number; total: number } | null;
  /** The caller named start_line/end_line — the model chose, so it is served. */
  explicitRange: boolean;
  /** Notices already sent for this path since it last changed. */
  echoes: number;
}

/**
 * The notice to send instead of the body, or null to send the body.
 *
 * `start`/`end` are the resolved 1-based window this call would show.
 */
export function unchangedReadNotice(
  label: string,
  start: number,
  end: number,
  state: ReadEchoState
): string | null {
  if (state.explicitRange) return null;
  if (!state.hasBeenRead || state.changed || state.stale) return null;
  if (state.echoes >= MAX_ECHOES) return null;

  const seen = state.seen;
  if (!seen) return null;
  // Anything outside what was shown is something new.
  if (start < seen.from || end > seen.to) return null;

  const extent =
    seen.from === 1 && seen.to >= seen.total
      ? `all ${seen.total} line(s)`
      : `lines ${seen.from}-${seen.to} of ${seen.total}`;

  return (
    `${label} is unchanged since you read ${extent} earlier in this conversation, ` +
    `so the text you already have is current and is not repeated here. ` +
    `To be sent the text anyway, read it with start_line and end_line.`
  );
}
