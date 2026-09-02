import type { ChatTimelineState } from '@/lib/chat-reducer';
import { describeToolEvent } from '@/components/ToolCallCard';
import { t } from '@/i18n';

/**
 * What a child agent is doing right now — its running call in its own
 * words, or its open thought — or null when nothing is in flight. The
 * child's row and the parent's live line both read this, so the two cannot
 * name different steps.
 */
export function liveStepOf(transcript: ChatTimelineState | undefined): { key: string; label: string } | null {
  if (!transcript) return null;
  const running = Object.values(transcript.toolCalls).find(
    (c) => c.status === 'pending' || c.status === 'running'
  );
  if (running) return { key: `tool:${running.id}`, label: describeToolEvent(running, true) };
  const last = transcript.turns[transcript.turns.length - 1];
  if (last?.kind === 'assistant') {
    const block = last.turn.body[last.turn.body.length - 1];
    if (block?.kind === 'thinking' && !block.endedAt) return { key: 'thinking', label: t('status.thinking') };
  }
  return null;
}
