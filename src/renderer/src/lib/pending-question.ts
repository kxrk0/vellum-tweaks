import { useChat } from '@/stores/chat';
import type { ToolCallView, Turn } from '@/stores/chat';

/**
 * The question the agent is currently waiting on, or null.
 *
 * Derived rather than stored: the LAST turn is a settled assistant turn whose
 * final tool call was `ask_followup_question`. The moment the user answers, a
 * new turn lands and this evaluates to null on its own — there is no state to
 * clear and nothing to get out of sync.
 *
 * Two surfaces read it. PendingQuestion renders the question above the
 * composer, and the assistant bubble uses it to hold its fold open: a turn
 * that asked something is paused, not finished, and collapsing its work to
 * "Worked 14s" while the question is still on screen breaks one run in half.
 */
export function findPendingQuestion(
  turns: readonly Turn[],
  toolCalls: Readonly<Record<string, ToolCallView>>
): ToolCallView | null {
  const last = turns[turns.length - 1];
  if (!last || last.kind !== 'assistant' || last.turn.streaming) return null;
  // The LAST call, not any call: ask_followup_question ends the turn, so a
  // pending question is always final. Work recorded after one means the turn
  // moved on and that question is history.
  const id = last.turn.toolCallIds[last.turn.toolCallIds.length - 1];
  if (!id) return null;
  const t = toolCalls[id];
  if (t?.name !== 'ask_followup_question') return null;
  return t.finalInput ? t : null;
}

export function usePendingQuestion(): ToolCallView | null {
  return useChat((s) => findPendingQuestion(s.turns, s.toolCalls));
}
