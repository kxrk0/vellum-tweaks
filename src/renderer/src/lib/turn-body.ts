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
      // Join the halves in place, then let the tool group follow the text.
      out[textIdx] = { kind: 'text', text: openRun.text + next.text };
      out.push(block);
      i++; // the `next` block was consumed by the join
      continue;
    }
    out.push(block);
  }
  return out;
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
  return activityBlocks.some((b) => (b.kind === 'tools' ? b.ids.length > 0 : !!b.text));
}
