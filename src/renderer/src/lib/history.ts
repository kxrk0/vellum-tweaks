import type { HistoryTurn } from '@shared/types';
import type { Turn, TurnBlock, ToolCallView } from '@/stores/chat';
import { stripContext } from '@shared/context-envelope';

/**
 * Project a persisted HistoryTurn[] payload into the renderer's live
 * conversation shape. Assistant turns carry their tool calls back via
 * `toolCallIds`, and the matching ToolCallView records (name, input,
 * raw result, error status) are returned in the `toolCalls` map — so a
 * reloaded session renders tool events + raw output exactly as it did
 * live, not a text-only stub. Shared by every entry point that opens a
 * stored session: auto-resume on launch, sidebar click, project list.
 */
/**
 * Was this session interrupted mid-run (app quit / crash while the agent was
 * still working)? Heuristic: a finished conversation ends with assistant
 * TEXT; an interrupted one ends with the model's last action being a tool
 * call — the persisted body's final block is a tools group (or, on legacy
 * rows without a body, tool calls with no answer text).
 */
export function isInterruptedHistory(history: HistoryTurn[]): boolean {
  const last = history[history.length - 1];
  if (!last || last.kind !== 'assistant') return false;
  if (last.body && last.body.length > 0) {
    return last.body[last.body.length - 1]!.kind === 'tools';
  }
  return (last.toolCalls?.length ?? 0) > 0 && !last.text?.trim();
}

export function historyToTurns(history: HistoryTurn[]): {
  turns: Turn[];
  toolCalls: Record<string, ToolCallView>;
} {
  const now = Date.now();
  const turns: Turn[] = [];
  const toolCalls: Record<string, ToolCallView> = {};

  history.forEach((h, i) => {
    if (h.kind === 'user') {
      turns.push({ kind: 'user', turn: { id: `u-${i}`, text: stripContext(h.text), ts: now } });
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
        // Rich replay payload from ui_meta — screenshots + structured card
        // views render exactly as they did live instead of text-parsing.
        display: tc.display,
      };
    }
    // Prefer the exact streamed order persisted on the turn. Legacy rows
    // (saved before ordering was tracked) carry no body — fall back to an
    // approximate reconstruction: tool group then answer text (the dominant
    // explore→reply shape).
    let body: TurnBlock[];
    if (h.body && h.body.length > 0) {
      body = h.body.map((b) => {
        if (b.kind === 'text') return { kind: 'text', text: b.text };
        // endedAt: 0 marks it SETTLED with no known duration. Leaving it
        // undefined told the row "still running", so every reloaded transcript
        // came back with its reasoning rows shimmering.
        if (b.kind === 'thinking') return { kind: 'thinking', text: b.text, startedAt: 0, endedAt: 0 };
        return { kind: 'tools', ids: [...b.ids] };
      });
    } else {
      body = [];
      // Legacy rows carry no body. Thinking led the turn in the old render, so
      // that is where the reconstruction puts it.
      if (h.thinking) body.push({ kind: 'thinking', text: h.thinking, startedAt: 0, endedAt: 0 });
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
