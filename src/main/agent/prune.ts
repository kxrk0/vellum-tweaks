import type { ContentBlock, Message } from '../providers/types';

/**
 * Cheap compaction pre-pass — shrink stale tool_result bodies WITHOUT an LLM
 * call. Old file dumps and command output dominate a long session's token
 * count but carry almost no decision value once the model has acted on them;
 * the decisions live in the assistant text, which this pass never touches.
 *
 * Pure and non-mutating: returns new message/block objects, sharing the
 * untouched ones.
 */

/** Keep this many leading characters of a pruned tool_result. */
const KEEP_CHARS = 400;
/** Bodies at or under this length aren't worth pruning. */
const MIN_PRUNE_CHARS = 700;

const marker = (dropped: number): string =>
  `\n…[pruned ${dropped} chars of stale tool output during compaction]`;

function pruneText(text: string): string {
  if (text.length <= MIN_PRUNE_CHARS) return text;
  return text.slice(0, KEEP_CHARS) + marker(text.length - KEEP_CHARS);
}

/**
 * @param skipTail — leave the last N messages untouched. The standalone
 *   tier-1 prune pass uses this so fresh tool output the model is still
 *   acting on is never clipped; the in-compaction call passes 0 because
 *   the tail is already excluded from the middle slice it receives.
 */
export function pruneToolResults(messages: readonly Message[], skipTail = 0): Message[] {
  const cut = skipTail > 0 ? Math.max(0, messages.length - skipTail) : messages.length;
  return messages.map((m, idx) => {
    if (idx >= cut) return m;
    if (m.role !== 'user' || typeof m.content === 'string') return m;
    let changed = false;
    const blocks = (m.content as ContentBlock[]).map((b) => {
      if (b.type !== 'tool_result') return b;
      if (typeof b.content === 'string') {
        const pruned = pruneText(b.content);
        if (pruned === b.content) return b;
        changed = true;
        return { ...b, content: pruned };
      }
      // Block-array results: prune text parts, drop image payloads (the
      // heaviest possible content, and stale screenshots have no reuse value).
      let blockChanged = false;
      const inner = b.content.map((c) => {
        if (c.type === 'text') {
          const pruned = pruneText(c.text);
          if (pruned !== c.text) {
            blockChanged = true;
            return { ...c, text: pruned };
          }
          return c;
        }
        blockChanged = true;
        return { type: 'text' as const, text: '[pruned stale image during compaction]' };
      });
      if (!blockChanged) return b;
      changed = true;
      return { ...b, content: inner };
    });
    return changed ? { ...m, content: blocks } : m;
  });
}
