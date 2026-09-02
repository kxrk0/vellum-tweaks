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

/** Iterations between recaps. Short enough to help, rare enough to stay quiet. */
export const RECAP_EVERY = 12;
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

  lines.push(
    'Re-read the request above and continue toward it. If it is already satisfied, finish; ' +
      'if you are repeating yourself, change approach instead of retrying.'
  );
  return lines.join('\n');
}

/**
 * The note injected when the model stops talking instead of calling
 * attempt_completion after it changed files.
 *
 * Measured in a sandbox run: the model ended with a summary that claimed a
 * README edit and a command registration that never happened — one of three
 * deliverables written. The prompt's self-check is prose; this is the record.
 * It says what actually changed and nothing else, so the model can hold its
 * own summary against it, and so can the reader.
 */
export function buildCompletionNudge(filesWritten: readonly string[]): string {
  const shown = filesWritten.slice(0, MAX_FILES);
  const rest = filesWritten.length - shown.length;
  return [
    '[completion] You stopped without calling attempt_completion.',
    `The files this turn actually changed: ${shown.join(', ')}${rest > 0 ? ` +${rest} more` : ''}. Nothing else was written.`,
    'If the request named deliverables that are not in that list, do them now.',
    'When the whole task is done, call attempt_completion with a summary that matches that list — do not describe work that is not in it.',
  ].join('\n');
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
    'Finish them now. If a step is no longer needed, call update_plan with it completed or removed and say why in your result. Then call attempt_completion again.'
  );
  return lines.join('\n');
}
