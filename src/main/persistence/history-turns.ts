import type { HistoryTurn, HistoryTurnBlock, ToolDisplay } from '@shared/types';
import type { Message } from '../providers/types';

/**
 * Flatten a stored tool_result `content` field (either a plain string or
 * an array of text/image blocks) into a single display string. Image
 * blocks collapse to a `[image]` marker — the raw base64 is never worth
 * dumping into the transcript.
 */
function flattenToolResultContent(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((b) => {
        if (b && typeof b === 'object' && 'type' in b) {
          const block = b as { type: string; text?: string };
          if (block.type === 'text') return block.text ?? '';
          if (block.type === 'image') return '[image]';
        }
        return '';
      })
      .join('');
  }
  return '';
}

/**
 * A chat's stored messages as the turns the renderer draws: consecutive
 * assistant rows folded into one turn, each tool call carrying its result
 * and its rich display (`ui_meta` scope `tool`), text and tool groups in
 * the order they streamed. The desktop's GetHistory and a runner's
 * `GET /v1/chats/:id/turns` both read a transcript through this, so a
 * remote task's history renders exactly as a local one does.
 */
export function historyTurnsOf(
  messages: readonly Message[],
  uiMeta: ReadonlyArray<{ scope: string; key: string; payload: unknown }>
): HistoryTurn[] {
  const turns: HistoryTurn[] = [];
  // Replay metadata (ui_meta): rich tool displays keyed by tool_use_id.
  const toolDisplays = new Map<string, ToolDisplay>();
  for (const m of uiMeta) {
    if (m.scope === 'tool') {
      toolDisplays.set(m.key, m.payload as ToolDisplay);
    }
  }
  // Tracks the most recent assistant turn so the tool_result frame
  // that follows it (stored as role:'user') can back-fill each call's
  // raw output + error status.
  let lastAssistant: HistoryTurn | undefined;

  // Body builders — mirror the live reducer's pushTextBlock/pushToolBlock
  // so a reloaded turn interleaves text ↔ tool groups exactly as it
  // streamed. Folding the next assistant message's blocks through the same
  // helpers also coalesces tool groups across merged tool-iteration rows
  // (tools→tools merge when no text intervenes), matching live grouping.
  type Block = HistoryTurnBlock;
  const pushText = (body: Block[], text: string): void => {
    if (!text) return;
    const last = body[body.length - 1];
    if (last && last.kind === 'text') last.text += text;
    else body.push({ kind: 'text', text });
  };
  const pushTool = (body: Block[], id: string): void => {
    const last = body[body.length - 1];
    if (last && last.kind === 'tools') last.ids.push(id);
    else body.push({ kind: 'tools', ids: [id] });
  };
  for (const m of messages) {
    // User messages are stored as either plain strings (text-only
    // sends) or block arrays — rich sends with images, or the pure
    // tool_result frame the agent loop appends after running tools.
    const blocks = typeof m.content === 'string'
      ? [{ type: 'text' as const, text: m.content }]
      : m.content;
    if (m.role === 'user') {
      // Back-fill tool results onto the preceding assistant turn.
      for (const b of blocks) {
        if (b.type !== 'tool_result') continue;
        const call = lastAssistant?.toolCalls?.find((c) => c.id === b.tool_use_id);
        if (call) {
          call.result = flattenToolResultContent(b.content);
          call.isError = b.is_error === true;
        }
      }
      const userText = blocks
        .filter((b): b is { type: 'text'; text: string } => b.type === 'text')
        .map((b) => b.text)
        .join('\n');
      const userImages = blocks
        .filter(
          (b): b is { type: 'image'; source: { type: 'base64'; media_type: string; data: string } } =>
            b.type === 'image'
        )
        .map((b) => ({ mediaType: b.source.media_type, base64: b.source.data }));
      // A pure tool-result frame carries no user text — nothing to
      // surface as its own turn once the results are back-filled. An
      // attachment on its own IS a turn, though: the reader sent
      // something.
      if (userText.trim() || userImages.length > 0) {
        turns.push({
          kind: 'user',
          text: userText,
          ...(userImages.length > 0 ? { images: userImages } : {}),
        });
      }
    } else if (m.role === 'assistant') {
      const text = blocks
        .filter((b): b is { type: 'text'; text: string } => b.type === 'text')
        .map((b) => b.text)
        .join('\n');
      const thinking = blocks
        .filter((b): b is { type: 'thinking'; text: string } => b.type === 'thinking')
        .map((b) => b.text)
        .join('\n');
      const toolCalls = blocks
        .filter(
          (
            b
          ): b is { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> } =>
            b.type === 'tool_use'
        )
        .map((b) => ({
          id: b.id,
          name: b.name,
          input: b.input ?? {},
          ...(toolDisplays.has(b.id) ? { display: toolDisplays.get(b.id) } : {}),
        }));
      // Exact streamed order: thinking, text and tool_use in place. A turn
      // that reasons, acts, then reasons again keeps both reasoning runs
      // where they happened; collapsing them into one leading block, as
      // this used to, showed the second thought before the tool that
      // prompted it.
      const msgBody: Block[] = [];
      for (const b of blocks) {
        if (b.type === 'text') pushText(msgBody, b.text);
        else if (b.type === 'tool_use') pushTool(msgBody, b.id);
        else if (b.type === 'thinking' && b.text) {
          msgBody.push({ kind: 'thinking', text: b.text });
        }
      }
      // Merge consecutive assistant messages — the agent loop's tool
      // iterations are stored as separate assistant rows separated only by
      // pure tool_result frames (which push no user turn). Folding them into
      // ONE turn matches the live grouping, so a reloaded session shows the
      // same single activity block instead of N split think/tool rows.
      const prev = turns[turns.length - 1];
      if (prev && prev.kind === 'assistant') {
        if (text) prev.text = prev.text ? `${prev.text}\n${text}` : text;
        if (thinking) prev.thinking = prev.thinking ? `${prev.thinking}\n${thinking}` : thinking;
        if (toolCalls.length > 0) prev.toolCalls = [...(prev.toolCalls ?? []), ...toolCalls];
        // Fold this message's blocks into the running body so tool groups
        // coalesce across the iteration boundary exactly like live.
        const body = (prev.body ??= []);
        for (const blk of msgBody) {
          if (blk.kind === 'text') pushText(body, blk.text);
          else if (blk.kind === 'thinking') body.push(blk);
          else for (const id of blk.ids) pushTool(body, id);
        }
        lastAssistant = prev;
      } else {
        const turn: HistoryTurn = {
          kind: 'assistant',
          text,
          thinking: thinking || undefined,
          toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
          body: msgBody.length > 0 ? msgBody : undefined,
        };
        turns.push(turn);
        lastAssistant = turn;
      }
    }
  }
  return turns;
}
