import type { HistoryTurn } from '@shared/types';
import type { Turn, TurnBlock, ToolCallView } from '@/stores/chat';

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
    // Prefer the exact streamed order persisted on the turn. Legacy rows
    // (saved before ordering was tracked) carry no body — fall back to an
    // approximate reconstruction: tool group then answer text (the dominant
    // explore→reply shape).
    let body: TurnBlock[];
    if (h.body && h.body.length > 0) {
      body = h.body.map((b) =>
        b.kind === 'text' ? { kind: 'text', text: b.text } : { kind: 'tools', ids: [...b.ids] }
      );
    } else {
      body = [];
      if (toolCallIds.length > 0) body.push({ kind: 'tools', ids: toolCallIds });
      if (h.text) body.push({ kind: 'text', text: h.text });
    }
    turns.push({
      kind: 'assistant',
      turn: {
        id: `a-${i}`,
        text: h.text,
        thinking: h.thinking ?? '',
        toolCallIds,
        body,
        streaming: false,
      },
    });
  });

  return { turns, toolCalls };
}
