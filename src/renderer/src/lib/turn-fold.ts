/**
 * When the run folds under its header.
 *
 * It used to fold only when the whole turn settled, so the reader watched the
 * steps stay open while the closing answer streamed in beneath them, and then
 * saw everything collapse at once after the last word (user report
 * 2026-09-13: "it writes everything, then Worked for happens, then the short
 * text"). The work was over long before the fold admitted it.
 *
 * The moment the work ends is knowable: the model stops calling tools and
 * starts writing prose that nothing follows. What is NOT knowable from one
 * frame is whether that prose is the answer or a sentence between two steps
 * — "Yazıldı. Tarayıcıda render edip kontrol ediyorum." looks identical to a
 * closing summary until the next tool call arrives. Folding on the first
 * character of every text block is what made an earlier version of this
 * snap open and shut all turn long (2026-09-10).
 *
 * So the rule waits: prose that has stood as the last thing in the turn for
 * `ANSWER_DWELL_MS` is the model talking to the reader, not to itself. A new
 * step resets it and the run opens again, because work resuming is exactly
 * when the steps matter.
 */

/** Long enough that a one-line narration is overtaken by its next tool call,
 *  short enough that the fold lands while the answer is still arriving. */
export const ANSWER_DWELL_MS = 700;

/**
 * How long work has to keep going before a folded run opens again.
 *
 * Reopening on the first step was right in principle and wrong in practice:
 * at the end of a turn a model alternates prose and small steps — write the
 * summary, delete the scratch file, write the rest — and each alternation
 * flipped the fold, so it flapped two or three times in the last second of
 * the run. A resumption has to outlast a beat to count as one.
 */
export const WORK_RESUMED_MS = 900;

export interface TurnFoldState {
  /** The turn is still producing output. */
  streaming: boolean;
  /** The turn ended by ASKING — paused, not finished. */
  awaiting: boolean;
  /** The reader opened the fold themselves. */
  userOpened: boolean;
  /** The closing prose has held the end of the turn past the dwell. */
  answering: boolean;
}

export function turnStepsOpen(s: TurnFoldState): boolean {
  // A question on screen is not a finished run; folding its work away and
  // calling it "Worked for 19s" breaks one run in half.
  if (s.awaiting) return true;
  // The reader's own choice outranks every rule below it.
  if (s.userOpened) return true;
  // A settled turn is folded; that is what "Worked for" means.
  if (!s.streaming) return false;
  // Live: open while there is work to watch, folded once the model has moved
  // on to explaining it.
  return !s.answering;
}

/**
 * A fold is a PREDICTION that the run is over, and it is made once.
 *
 * The two timers above are right about each moment and wrong about the turn:
 * every stretch of prose is a candidate answer, so the block folds; every step
 * says work resumed, so it opens. A model maintaining a plan writes prose,
 * takes a small step, writes prose, takes a small step — so the block pulsed
 * open and shut about once a second for the whole turn (user report
 * 2026-09-21).
 *
 * The next step is what disproves the prediction. Having been disproved once,
 * it is not made again in the same turn: the run stays open until `streaming`
 * goes false, which is the fold "Worked for" actually means and which this
 * cannot block.
 */
export interface FoldMemory {
  /** The dwell has folded the block at least once this turn. */
  predicted: boolean;
  /** Work resumed after a fold, so the prediction was wrong. */
  disproved: boolean;
}

export const NO_FOLD_YET: FoldMemory = { predicted: false, disproved: false };

/** May the dwell fold the block right now? */
export function mayPredictEnd(m: FoldMemory): boolean {
  return !m.disproved;
}

/** The dwell folded it. */
export function onPredictedEnd(m: FoldMemory): FoldMemory {
  return { ...m, predicted: true };
}

/** Work resumed — and if something had been folded away, it was a bad call. */
export function onWorkResumed(m: FoldMemory): FoldMemory {
  return m.predicted ? { predicted: true, disproved: true } : m;
}
