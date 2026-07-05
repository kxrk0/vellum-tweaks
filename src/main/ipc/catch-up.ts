/**
 * Session-switch catch-up — what a user returning to a RUNNING chat has
 * missed. Pulled out of ipc/chat.ts because this logic has been reworked
 * twice (committed-history tail, then the in-flight partial) and deserves
 * its own tests.
 */

interface HistoryBlock {
  type: string;
  text?: string;
}

export interface CatchUpMessage {
  role: string;
  content: string | HistoryBlock[];
}

/** A user-role frame whose content is only tool_result blocks is loop
 *  plumbing, not an authored message — the walk continues past it. */
function isToolResultFrame(content: string | HistoryBlock[]): boolean {
  return (
    typeof content !== 'string' &&
    content.length > 0 &&
    content.every((b) => b.type === 'tool_result')
  );
}

/**
 * Assistant text streamed since the last REAL user message, newest turn
 * only, plus the in-flight iteration's uncommitted partial. Empty string
 * when there is nothing to replay.
 */
export function extractCatchUpTail(
  history: readonly CatchUpMessage[],
  partial: string
): string {
  let tail = '';
  for (let i = history.length - 1; i >= 0; i--) {
    const m = history[i]!;
    if (m.role === 'user' && !isToolResultFrame(m.content)) break;
    if (m.role !== 'assistant') continue;
    const blocks: HistoryBlock[] =
      typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content;
    for (let b = blocks.length - 1; b >= 0; b--) {
      const blk = blocks[b]!;
      if (blk.type === 'text' && blk.text) tail = blk.text + (tail ? `\n${tail}` : '');
    }
  }
  if (partial) tail = tail ? `${tail}\n${partial}` : partial;
  return tail;
}
