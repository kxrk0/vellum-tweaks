import type { Message } from '../providers/types';

/**
 * A short "here is where you are" note injected into a long turn.
 *
 * Fifty iterations is a lot of context to hold. What degrades first is not
 * knowledge of the codebase — that is in the history — but the thread of the
 * task: which files are already done, what the last command said, what is left.
 * Compaction addresses size; this addresses orientation, and it is cheap
 * enough to run while the history still fits comfortably.
 *
 * Deterministic — no model call. It reports facts the loop already tracked.
 */

/**
 * Iterations between recaps.
 *
 * Twelve was chosen when the recap only carried orientation, and it left the
 * runs that most needed it unserved: traced 2026-09-17, an 18-step run that
 * spent five calls failing the same way saw exactly one recap, at step 12,
 * long after the thrash began. Five catches a run going wrong while there is
 * still a turn left to change it, and a run that finishes in four — most of
 * them — never sees one at all.
 */
export const RECAP_EVERY = 5;
/** Files named before the rest are counted. */
const MAX_FILES = 8;

export interface RecapInput {
  /** Iteration number within the current turn (1-based). */
  iteration: number;
  /** The user's request that started this turn, already trimmed. */
  goal: string;
  /** Repo-relative paths written this turn. */
  filesWritten: readonly string[];
  /** Ordered trail of files read or written. */
  trail: readonly string[];
  /** Plan progress, when the turn wrote a plan. */
  plan?: { total: number; completed: number; nextStep?: string } | undefined;
  /** Tool calls made so far this turn, and how many of them failed. */
  calls?: { total: number; failed: number } | undefined;
  /** Input tokens spent so far this turn, summed over model calls. */
  inputTokens?: number | undefined;
}

/** The recap text, or null when there is nothing worth saying yet. */
export function buildRecap(input: RecapInput): string | null {
  if (input.filesWritten.length === 0 && input.trail.length === 0 && !input.plan) return null;

  const lines: string[] = [
    `[recap] Step ${input.iteration} of this turn. The request was: ${input.goal}`,
  ];

  if (input.filesWritten.length > 0) {
    const shown = input.filesWritten.slice(0, MAX_FILES);
    const rest = input.filesWritten.length - shown.length;
    lines.push(`Changed so far: ${shown.join(', ')}${rest > 0 ? ` +${rest} more` : ''}.`);
  } else {
    lines.push('Nothing has been written yet — you have only been reading.');
  }

  if (input.plan) {
    lines.push(
      `Plan: ${input.plan.completed}/${input.plan.total} steps done` +
        (input.plan.nextStep ? `; next is "${input.plan.nextStep}".` : '.')
    );
  }

  // What this turn has cost so far.
  //
  // Nothing told the model it was running long. The same one-line question was
  // answered in 2 calls on one run and 18 on the next (traced 2026-09-17), and
  // from inside the loop the two are indistinguishable — there is no step
  // budget by design, so awareness is the only brake. Stated, not enforced.
  if (input.calls && input.calls.total > 0) {
    const spent =
      input.inputTokens && input.inputTokens > 0
        ? `, ~${Math.round(input.inputTokens / 1000)}k tokens of context`
        : '';
    const failed = input.calls.failed > 0 ? `, ${input.calls.failed} of them failed` : '';
    lines.push(`Cost so far this turn: ${input.calls.total} tool calls${failed}${spent}.`);
  }

  lines.push(
    'Re-read the request above and continue toward it. If it is already satisfied, finish; ' +
      'if you are repeating yourself, change approach instead of retrying.'
  );
  return lines.join('\n');
}

/** The user text that opened this turn — the goal a long run drifts away from. */
export function goalFromHistory(history: readonly Message[], maxChars = 400): string {
  for (let i = history.length - 1; i >= 0; i--) {
    const msg = history[i]!;
    if (msg.role !== 'user') continue;
    const text =
      typeof msg.content === 'string'
        ? msg.content
        : msg.content
            .filter((b): b is Extract<typeof b, { type: 'text' }> => b.type === 'text')
            .map((b) => b.text)
            .join(' ');
    const trimmed = text.trim();
    // Skip the harness's own injections — they are not the user's goal.
    if (!trimmed || trimmed.startsWith('[auto-verify]') || trimmed.startsWith('[self-review]') ||
        trimmed.startsWith('[plan]') || trimmed.startsWith('[recap]') ||
        trimmed.startsWith('[completion]')) {
      continue;
    }
    return trimmed.length > maxChars ? `${trimmed.slice(0, maxChars)}…` : trimmed;
  }
  return '(the original request is no longer in history)';
}

/**
 * The model called attempt_completion while its own plan still lists open
 * steps. Hand the list back once. The prompt's "every step you said you
 * would do is done or renegotiated" is prose; this is the data, and the
 * model wrote it.
 */
export function buildPlanNudge(open: readonly string[]): string {
  const shown = open.slice(0, MAX_FILES);
  const lines = [
    `[plan] You called attempt_completion, but your plan still has ${open.length} step${open.length === 1 ? '' : 's'} not completed:`,
    ...shown.map((t) => `- ${t}`),
  ];
  if (open.length > shown.length) lines.push(`- and ${open.length - shown.length} more`);
  lines.push(
    'Finish them now. If a step is no longer needed, call update_plan with it completed or removed and say why in your result. Then call attempt_completion again, in the language the user writes in.'
  );
  return lines.join('\n');
}
