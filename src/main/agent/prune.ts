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

export interface PruneResult {
  messages: Message[];
  /**
   * Paths whose `read_file` result was clipped by this pass.
   *
   * The read-before-edit invariant is bookkeeping over the model's context:
   * it exists so an edit is never written from hallucinated content. Pruning
   * cuts a file dump to its first 400 characters, which removes exactly the
   * evidence the invariant stands on — while the tracker goes on reporting
   * the file as read. The model then builds a SEARCH block from memory, it
   * does not match, and three of those in a row trip the stuck detector.
   *
   * The caller hands these to FileStateTracker.forgetRead so the next edit
   * gets the cheap "read it first" refusal instead of a failing match.
   */
  forgottenReads: string[];
}

/** Map tool_use_id → path for every `read_file` call in the history.
 *
 *  Only read_file: its result IS the file content, so clipping it is what
 *  costs the model its knowledge. A write's result is a short confirmation
 *  and the content came from the model's own message, which is never pruned. */
function readFilePathsById(messages: readonly Message[]): Map<string, string> {
  const byId = new Map<string, string>();
  for (const m of messages) {
    if (m.role !== 'assistant' || typeof m.content === 'string') continue;
    for (const b of m.content as ContentBlock[]) {
      if (b.type !== 'tool_use' || b.name !== 'read_file') continue;
      const p = (b.input as Record<string, unknown>)['path'];
      if (typeof p === 'string' && p) byId.set(b.id, p);
    }
  }
  return byId;
}

/** Every path this slice of history read with `read_file`. Used to subtract
 *  the files that are still legible somewhere else before forgetting any. */
export function readFilePaths(messages: readonly Message[]): string[] {
  return [...new Set(readFilePathsById(messages).values())];
}

/**
 * @param skipTail — leave the last N messages untouched. The standalone
 *   tier-1 prune pass uses this so fresh tool output the model is still
 *   acting on is never clipped; the in-compaction call passes 0 because
 *   the tail is already excluded from the middle slice it receives.
 */
export function pruneToolResults(messages: readonly Message[], skipTail = 0): PruneResult {
  const cut = skipTail > 0 ? Math.max(0, messages.length - skipTail) : messages.length;
  const readPaths = readFilePathsById(messages);
  const forgotten = new Set<string>();

  const out = messages.map((m, idx) => {
    if (idx >= cut) return m;
    if (m.role !== 'user' || typeof m.content === 'string') return m;
    let changed = false;
    const blocks = (m.content as ContentBlock[]).map((b) => {
      if (b.type !== 'tool_result') return b;
      const readPath = readPaths.get(b.tool_use_id);
      const noteForgotten = (): void => {
        if (readPath) forgotten.add(readPath);
      };
      if (typeof b.content === 'string') {
        const pruned = pruneText(b.content);
        if (pruned === b.content) return b;
        changed = true;
        noteForgotten();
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
      noteForgotten();
      return { ...b, content: inner };
    });
    return changed ? { ...m, content: blocks } : m;
  });

  return { messages: out, forgottenReads: [...forgotten] };
}
