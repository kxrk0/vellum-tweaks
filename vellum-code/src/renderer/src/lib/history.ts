import type { HistoryTurn } from '@shared/types';
import type { Turn, ToolCallView } from '@/stores/chat';

/**
 * Project a persisted HistoryTurn[] payload into the renderer's live
 * conversation shape. Assistant turns carry their tool calls back via
 * `toolCallIds`, and the matching ToolCallView records (name, input,
 * raw result, error status) are returned in the `toolCalls` map — so a
 * reloaded session renders tool events + raw output exactly as it did
 * live, not a text-only stub. Shared by every entry point that opens a
 * stored session: auto-resume on launch, sidebar click, project list.
 */
export function historyToTurns(history: HistoryTurn[]): {
  turns: Turn[];
  toolCalls: Record<string, ToolCallView>;
} {
  const now = Date.now();
  const turns: Turn[] = [];
  const toolCalls: Record<string, ToolCallView> = {};

  history.forEach((h, i) => {
    if (h.kind === 'user') {
      turns.push({ kind: 'user', turn: { id: `u-${i}`, text: h.text, ts: now } });
      return;
    }
    const toolCallIds: string[] = [];
    for (const tc of h.toolCalls ?? []) {
      toolCallIds.push(tc.id);
      toolCalls[tc.id] = {
        id: tc.id,
        name: tc.name,
        partialJson: '',
        finalInput: tc.input,
        status: tc.isError ? 'error' : 'success',
        result: tc.result,
        isError: tc.isError,
      };
    }
    turns.push({
      kind: 'assistant',
      turn: {
        id: `a-${i}`,
        text: h.text,
        thinking: h.thinking ?? '',
        toolCallIds,
        streaming: false,
      },
    });
  });

  return { turns, toolCalls };
}
