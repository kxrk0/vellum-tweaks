import type { TurnBlock } from '@/stores/chat';

/**
 * Heal a sentence a tool call cut in half.
 *
 * Models routinely emit a tool call mid-sentence — "…then I'll inspect the"
 * [read_file] "critical files." — and because the body preserves stream order,
 * the timeline rendered the fragment, a tool card, then the rest, splitting the
 * word across a card boundary ("inceleye" | card | "ceğim.").
 *
 * When a text run ends mid-word and the next one resumes mid-word, the two
 * halves are joined and the tool group moves after the healed text. The test
 * is deliberately narrow — the first half must end on a letter or digit (no
 * sentence-ending punctuation, no trailing space) and the second must start on
 * a lowercase letter or digit — so a model that genuinely starts a new sentence
 * after acting keeps its natural order.
 */

const ENDS_MID_WORD = /[\p{L}\p{N}]$/u;
const STARTS_MID_WORD = /^[\p{Ll}\p{N}]/u;

function joinsMidWord(before: string, after: string): boolean {
  return ENDS_MID_WORD.test(before) && STARTS_MID_WORD.test(after);
}

/**
 * Split a continuation into "the rest of the interrupted sentence" and
 * "whatever came after it".
 *
 * A blank line is the clearest boundary — the model has moved on to a new
 * paragraph. Failing that, the end of the first sentence. If neither appears,
 * the whole thing is the finished sentence.
 */
export function splitAfterSentence(text: string): [head: string, tail: string] {
  const para = text.search(/\r?\n\s*\r?\n/);
  if (para !== -1) {
    const gap = /\r?\n\s*\r?\n/.exec(text)!;
    return [text.slice(0, para), text.slice(para + gap[0].length)];
  }
  const sentence = /[.!?…](\s|$)/.exec(text);
  if (sentence && sentence.index + 1 < text.length) {
    const cut = sentence.index + sentence[0].length;
    const tail = text.slice(cut).trim();
    if (tail) return [text.slice(0, cut).trimEnd(), tail];
  }
  return [text, ''];
}

export function healSplitWords(body: readonly TurnBlock[]): TurnBlock[] {
  const out: TurnBlock[] = [];
  for (let i = 0; i < body.length; i++) {
    const block = body[i]!;
    const next = body[i + 1];
    // The open text run is the last text block, provided only tool groups
    // follow it — a second interruption in the same sentence must join back
    // onto the same run, not onto the tool card that healed the first.
    let textIdx = -1;
    for (let j = out.length - 1; j >= 0; j--) {
      const candidate = out[j]!;
      if (candidate.kind === 'text') {
        textIdx = j;
        break;
      }
    }
    const openRun = textIdx === -1 ? null : (out[textIdx] as { kind: 'text'; text: string });
    if (
      block.kind === 'tools' &&
      openRun &&
      next?.kind === 'text' &&
      joinsMidWord(openRun.text, next.text)
    ) {
      // Only the rest of the interrupted SENTENCE belongs to the first half.
      // The continuation usually carries the turn's answer behind it — "…yorum.
      // \n\nYılan oyununu hazırladım." — and swallowing that whole made the
      // joined block the turn's last text. The fold then treated it as the
      // answer and left the tool card above it as activity, so the card
      // rendered BEFORE the sentence that announced it.
      const [head, tail] = splitAfterSentence(next.text);
      out[textIdx] = { kind: 'text', text: openRun.text + head };
      out.push(block);
      if (tail) out.push({ kind: 'text', text: tail });
      i++; // the `next` block was consumed by the join
      continue;
    }
    out.push(block);
  }
  return out;
}

/**
 * Shortest text that can stand as a turn's answer when work follows it.
 *
 * Narration the model writes before acting ("Creating script.js.") is one
 * short clause; a reply the reader is meant to keep is not.
 */
const ANSWER_MIN_CHARS = 120;

/**
 * Index of the block that is this turn's answer, or -1 when it has none.
 *
 * When the turn signed off with `attempt_completion`, THAT is the answer and
 * nothing else competes with it: every text block before it is narration
 * written on the way. Skipping this let a turn print its running commentary
 * above its own summary, outside the fold, as though the two were one reply.
 *
 * Without a sign-off the answer is the last text block — a turn that ends on
 * the tool call it just described still has one, and folding it away left
 * nothing but "Worked 12s". But a block with work AFTER it is only the answer
 * when it reads like one. Lifting a short mid-run narration out of the fold
 * printed it BELOW the very card it was announcing: "Created script.js" and
 * then, under it, "Creating script.js."
 *
 * @param signedOff the turn called `attempt_completion`
 */
export function pickAnswerIndex(body: readonly TurnBlock[], signedOff = false): number {
  if (signedOff) return -1;
  let idx = -1;
  for (let i = body.length - 1; i >= 0; i--) {
    const b = body[i]!;
    if (b.kind === 'text' && b.text) {
      idx = i;
      break;
    }
  }
  if (idx === -1) return -1;
  // Empty groups and blank text runs are not work — a trailing empty block
  // must not make a closing reply look like mid-run narration.
  const workFollows = body
    .slice(idx + 1)
    .some((b) =>
      b.kind === 'tools' ? b.ids.length > 0 : b.kind === 'thinking' ? false : !!b.text.trim()
    );
  if (!workFollows) return idx;
  const block = body[idx]!;
  if (block.kind !== 'text') return idx;
  return block.text.trim().length >= ANSWER_MIN_CHARS ? idx : -1;
}

/**
 * Whether a finished turn earns the "Worked for X" fold.
 *
 * The fold exists to get tool activity out of the way of the answer. A turn
 * that only thought before replying has no activity to hide — and thinking is
 * already its own collapsible block, so folding it produced two nested
 * disclosures over a one-line reply, under a "Worked 47s" header that made a
 * greeting look like a job.
 *
 * @param activityBlocks the body minus the answer block
 * @param subagentCount  child agents this turn spawned
 */
export function turnHasActivity(
  activityBlocks: readonly TurnBlock[],
  subagentCount: number
): boolean {
  if (subagentCount > 0) return true;
  return activityBlocks.some((b) => {
    if (b.kind === 'tools') return b.ids.length > 0;
    // Reasoning is its own collapsible block wherever it sits, so it is not
    // what the fold is for — this held before thinking moved into the body
    // and has to keep holding now that it is here.
    if (b.kind === 'thinking') return false;
    return !!b.text;
  });
}

/**
 * Separate the completion call from the turn's activity.
 *
 * `attempt_completion` is the turn's RESULT, not work done along the way, but
 * it arrives as a tool call like any other — so the fold swallowed it and the
 * user had to expand "Worked 12s" to read what had been accomplished.
 *
 * @param nameOf resolves a tool_use id to its tool name
 */
export function splitCompletion(
  body: readonly TurnBlock[],
  nameOf: (id: string) => string | undefined
): { activity: TurnBlock[]; completionIds: string[] } {
  const completionIds: string[] = [];
  const activity: TurnBlock[] = [];
  for (const b of body) {
    if (b.kind !== 'tools') {
      activity.push(b);
      continue;
    }
    const rest: string[] = [];
    for (const id of b.ids) {
      if (nameOf(id) === 'attempt_completion') completionIds.push(id);
      else rest.push(id);
    }
    if (rest.length > 0) activity.push({ kind: 'tools', ids: rest });
  }
  // A turn can still declare itself finished more than once — a model that
  // signs off, is steered by the user mid-run and signs off again. Only the
  // last one describes the turn as it actually ended; stacking them printed
  // the same summary twice in slightly different words.
  return {
    activity,
    completionIds: completionIds.length > 1 ? completionIds.slice(-1) : completionIds,
  };
}
