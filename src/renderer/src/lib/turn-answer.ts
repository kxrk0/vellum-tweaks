import type { RenderSegment } from './activity-run';

/**
 * Which segment of a turn is the ANSWER — the part that stands outside the
 * fold, in full, because it is addressed to the reader.
 *
 * The rule used to be "the text that ENDS the body, and only while no
 * sign-off exists". That is right while the turn streams: a paragraph with a
 * tool call after it turned out to be narration, and treating every text
 * block as an answer made the fold snap open and shut all turn long
 * (2026-09-10).
 *
 * It is wrong once the turn has SETTLED. A model that writes its closing
 * report and then tidies up — deletes the two temporary scripts it measured
 * with, takes one last screenshot — has put a step after its answer, and the
 * whole report was then folded away under "Worked for 19s" with the steps
 * (user screenshot 2026-09-14: a contrast table, the conclusion, the caveat,
 * all inside the fold). Nothing is left outside it but a clock.
 *
 * So the question changes with the turn's state:
 *
 *   streaming  — only prose that ENDS the body can be the answer, because
 *                mid-run narration is indistinguishable from a closing
 *                summary until the next call arrives.
 *   settled    — the last prose IS the answer. Nothing more is coming, so
 *                what the model said last is what it said to the reader; the
 *                tidying that followed stays where it happened, in the fold.
 *
 * Two turns have no answer at all: one that signed off through
 * `attempt_completion` (that text is the answer and is lifted out of the body
 * before this ever sees it) and one that was cut short — an interrupted turn
 * ended without addressing anyone, and promoting whatever it last muttered
 * would dress an abort up as a conclusion.
 */
export interface AnswerPick {
  streaming: boolean;
  /** The turn closed with `attempt_completion`. */
  hasSignoff: boolean;
  /** The turn ended in an error or an abort rather than on its own terms. */
  interrupted: boolean;
}

export function pickAnswerIndex(segments: readonly RenderSegment[], s: AnswerPick): number {
  if (s.hasSignoff || s.interrupted) return -1;
  const last = segments.length - 1;
  if (last < 0) return -1;
  if (segments[last]!.kind === 'text') return last;
  if (s.streaming) return -1;
  for (let i = last; i >= 0; i -= 1) {
    if (segments[i]!.kind === 'text') return i;
  }
  return -1;
}
