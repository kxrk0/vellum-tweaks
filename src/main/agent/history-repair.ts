import type { Message, ContentBlock } from '../providers/types';

/**
 * Every tool call in the history must be answered.
 *
 * The provider contract is not a suggestion: OpenAI-compatible endpoints
 * reject the whole request when an assistant message carries `tool_calls`
 * and the messages after it do not answer every `tool_call_id`
 * ("insufficient tool messages following tool_calls message", HTTP 400), and
 * Anthropic refuses the mirror image of it. The conversation is then dead —
 * not the turn, the CONVERSATION, because the malformed frame is in history
 * and every later message replays it. That is what the user hit: three files
 * written, the turn interrupted, and then "devam et" and every message after
 * it answered with a 400 (screenshot 2026-09-14).
 *
 * The hole opens in one place. `singleTurn` appends the assistant message the
 * moment the stream ends, and executes the calls AFTER that — so an abort, a
 * thrown tool, or a window closing between the two leaves tool_use blocks
 * with nothing answering them. `singleTurn` now closes the frame itself in a
 * `finally`; this module is the net under it, and the only thing that can
 * heal a chat whose broken frame is already persisted in SQLite and replayed
 * at construction.
 *
 * It repairs two shapes, and it is deliberately blunt about both:
 *
 *  - a tool_use with no tool_result gets a synthetic one saying the call did
 *    not complete. The wording matters: the model reads it, and "no result"
 *    invites it to assume the work happened. It is told the call was
 *    interrupted and nothing is known to have changed, which is the truth.
 *  - a tool_result answering nothing is DROPPED. Compaction can clip the
 *    assistant message that asked for it, and an unanswered answer is the
 *    same 400 from the other side.
 *
 * Pure: takes a history, returns a history, touches no clock and no I/O.
 * Returns the SAME array when nothing was wrong, so the common path costs one
 * scan and no allocation.
 */

export const INTERRUPTED_RESULT =
  'This tool call did not complete — the turn was interrupted before a result came back. ' +
  'Nothing is known to have changed. Check the current state before assuming it ran, ' +
  'and re-issue the call if you still need it.';

const toolUseIdsOf = (content: Message['content']): string[] => {
  if (typeof content === 'string') return [];
  const ids: string[] = [];
  for (const b of content) if (b.type === 'tool_use') ids.push(b.id);
  return ids;
};

const isToolResultFrame = (msg: Message | undefined): boolean => {
  if (!msg || msg.role !== 'user' || typeof msg.content === 'string') return false;
  return msg.content.some((b) => b.type === 'tool_result');
};

const syntheticResult = (id: string): ContentBlock => ({
  type: 'tool_result',
  tool_use_id: id,
  content: INTERRUPTED_RESULT,
  is_error: true,
});

export function repairToolFrames(history: readonly Message[]): Message[] {
  const out: Message[] = [];
  let changed = false;
  /** Ids the assistant message immediately before this point asked for. */
  let open: string[] = [];

  for (let i = 0; i < history.length; i += 1) {
    const msg = history[i]!;

    if (msg.role === 'user' && typeof msg.content !== 'string') {
      const answered = new Set<string>();
      const kept: ContentBlock[] = [];
      let touched = false;
      for (const b of msg.content) {
        if (b.type !== 'tool_result') {
          kept.push(b);
          continue;
        }
        // An answer to a call nobody made is rejected exactly like a call
        // nobody answered. Compaction is how these appear.
        if (!open.includes(b.tool_use_id)) {
          changed = true;
          touched = true;
          continue;
        }
        answered.add(b.tool_use_id);
        kept.push(b);
      }
      // Close the frame: anything the assistant asked for that this message
      // did not answer is answered here, in the same message, because the
      // Anthropic shape wants every result for one turn in ONE user message.
      if (open.length > 0) {
        for (const id of open) {
          if (!answered.has(id)) {
            kept.push(syntheticResult(id));
            changed = true;
            touched = true;
          }
        }
      }
      open = [];
      if (kept.length === 0) {
        // Every block was an orphan — the message has nothing left to say.
        changed = true;
        continue;
      }
      out.push(touched ? { ...msg, content: kept } : msg);
      continue;
    }

    // Any other message ends an open frame. A user's typed message, an
    // assistant message, a second tool-calling turn — none of them answer the
    // calls above, so the answers go in before this message.
    if (open.length > 0) {
      out.push({ role: 'user', content: open.map(syntheticResult) });
      changed = true;
      open = [];
    }

    if (msg.role === 'assistant') open = toolUseIdsOf(msg.content);
    out.push(msg);
  }

  // A frame left open at the very end — the live case: the turn died between
  // the assistant message and its results, and the next request is about to
  // carry it.
  if (open.length > 0) {
    out.push({ role: 'user', content: open.map(syntheticResult) });
    changed = true;
  }

  return changed ? out : (history as Message[]);
}
