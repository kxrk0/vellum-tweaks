import { memo } from 'react';
import { useChat } from '@/stores/chat';
import { AskFollowupCard } from '../AskFollowupCard';
import { AttemptCompletionCard } from '../AttemptCompletionCard';

/**
 * The two calls that END a turn, by id.
 *
 * `lib/turn-body` lifts `attempt_completion` and `ask_followup_question` out of
 * the activity run — the first is the turn's ANSWER and the second is what it
 * is waiting on, so neither is work along the way — and hands MessageBubble
 * their ids. This resolves an id to the card that renders it.
 *
 * It is what is left of `ToolCallCard`: that component read the call out of the
 * store and then returned one of these two on its first two lines, and
 * everything below — the header, the collapse, the diff preview, the result
 * body — was reachable only from a tool row's disclosure, which no longer
 * exists (user call 2026-09-21).
 */
export const TurnEndCard = memo(function TurnEndCard({ toolId }: { toolId: string }) {
  const tool = useChat((s) => s.toolCalls[toolId]);
  if (!tool) return null;
  if (tool.name === 'ask_followup_question') return <AskFollowupCard tool={tool} />;
  if (tool.name === 'attempt_completion') return <AttemptCompletionCard tool={tool} />;
  return null;
});
