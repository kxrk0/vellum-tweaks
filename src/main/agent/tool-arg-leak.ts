/**
 * Strip a tool call the model typed as text instead of calling.
 *
 * The gpt-oss family sometimes writes a tool's ARGUMENTS into the text channel
 * and stops, so the transcript ends with a bare
 * `{"end_line":200,"path":"index.html","start_line":1}` — the arguments of a
 * read_file it never actually issued. Nothing consumed it, nothing ran, and it
 * sat in history as visible garbage for the rest of the conversation.
 *
 * Deliberately narrow, because a coding model emitting JSON on purpose is
 * routine. All of these must hold:
 *
 *  - it is the LAST thing in the text, at a line start, outside any ``` fence;
 *  - it parses as a flat object (no nested objects or arrays);
 *  - every key belongs to a tool's argument schema;
 *  - at least one key is structural — a path, command, pattern or url. A lone
 *    `{"reason": "..."}` is prose-shaped and left alone;
 *  - `result` is absent. That one belongs to attempt_completion and has its own
 *    salvage path in completion-leak.ts, which reconstructs the answer rather
 *    than deleting it.
 *
 * A leak does not have to be COMPLETE. gpt-oss 120b wrote
 * `{ "path": "index.html", "content": "<!DOCTYPE html>…` and kept going for a
 * screenful — an entire page of HTML pouring into the chat as prose, with no
 * closing brace anywhere, so the parse above could never fire (user screenshot
 * 2026-09-14). An unterminated object whose leading keys are all tool
 * arguments is the same failure caught earlier, and it is the shape that hurts
 * most: the longer it runs, the more of it the reader has to scroll past.
 */

/** Argument names across the fifteen tools. */
const ARG_KEYS = new Set([
  'path', 'start_line', 'end_line', 'content', 'diff', 'reason',
  'command', 'timeout', 'cwd',
  'pattern', 'glob', 'recursive',
  'url', 'query', 'full_page',
  'question', 'suggestions',
  'subagent_type', 'prompt', 'description',
  'skill', 'args',
]);

/** Keys that make the object a tool call rather than a sentence. */
const STRUCTURAL_KEYS = new Set(['path', 'command', 'pattern', 'url', 'diff', 'skill']);

/** True when the position is inside an open fence. */
function insideFence(text: string, index: number): boolean {
  const before = text.slice(0, index);
  let count = 0;
  const re = /^\s{0,3}(`{3,}|~{3,})/gm;
  while (re.exec(before) !== null) count++;
  return count % 2 === 1;
}

/** The keys an unterminated object has stated so far: `"key":` at depth 1. */
function leadingKeys(segment: string): string[] | null {
  // Only the part before the first value that runs away — enough to judge.
  const keys: string[] = [];
  const re = /"([A-Za-z_][A-Za-z0-9_]*)"\s*:/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(segment)) !== null) {
    keys.push(m[1]!);
    // A key deep inside a string value would keep matching forever; four is
    // more than any tool takes and enough to decide.
    if (keys.length >= 4) break;
  }
  return keys.length > 0 ? keys : null;
}

/**
 * A `{` at a line start, outside a fence, that never closes — the truncated
 * leak. Returns the segment from that brace to the end, or null.
 */
function findUnterminatedLeak(text: string): string | null {
  const re = /^[ \t]*\{/gm;
  let match: RegExpExecArray | null;
  let candidate = -1;
  while ((match = re.exec(text)) !== null) {
    const at = match.index + match[0].indexOf('{');
    if (!insideFence(text, at)) candidate = at;
  }
  if (candidate === -1) return null;

  const segment = text.slice(candidate);
  // Whole objects are the other function's job; this one is for the runaway.
  try {
    JSON.parse(segment);
    return null;
  } catch {
    // Not parseable — which is the case being looked for.
  }

  const keys = leadingKeys(segment);
  if (!keys) return null;
  if (keys.includes('result')) return null;
  if (!keys.every((k) => ARG_KEYS.has(k))) return null;
  if (!keys.some((k) => STRUCTURAL_KEYS.has(k))) return null;

  const before = text.slice(0, candidate).replace(/\s+$/, '');
  return text.slice(before.length);
}

/**
 * The exact trailing segment to remove, or null when nothing qualifies.
 * Includes the whitespace that separated it from the prose above.
 */
export function findToolArgLeak(text: string): string | null {
  const trimmedEnd = text.replace(/\s+$/, '');
  if (!trimmedEnd.endsWith('}')) return findUnterminatedLeak(text);

  const open = trimmedEnd.lastIndexOf('{');
  if (open === -1) return findUnterminatedLeak(text);
  // Must start a line: an object closing a sentence is prose, not a call.
  const lineStart = trimmedEnd.lastIndexOf('\n', open) + 1;
  // A trailing brace that belongs to something else — a CSS rule inside a
  // runaway `content` value, say — falls through to the truncated scan
  // rather than ending the search.
  if (trimmedEnd.slice(lineStart, open).trim() !== '') return findUnterminatedLeak(text);
  if (insideFence(trimmedEnd, open)) return findUnterminatedLeak(text);

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmedEnd.slice(open));
  } catch {
    // A `}` at the end does not make it one object: the runaway shape can end
    // with a brace that belongs to something inside it.
    return findUnterminatedLeak(text);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;

  const entries = Object.entries(parsed as Record<string, unknown>);
  if (entries.length === 0) return null;
  if (entries.some(([, v]) => v !== null && typeof v === 'object')) return null;

  const keys = entries.map(([k]) => k);
  if (keys.includes('result')) return null;
  if (!keys.every((k) => ARG_KEYS.has(k))) return null;
  if (!keys.some((k) => STRUCTURAL_KEYS.has(k))) return null;

  // Take the separating whitespace with it so no blank tail is left behind.
  const keepTo = text.lastIndexOf(trimmedEnd.slice(open));
  const beforeSegment = text.slice(0, keepTo).replace(/\s+$/, '');
  return text.slice(beforeSegment.length);
}

/**
 * The text with a leaked tool call removed, and the leak itself.
 *
 * It returned only the text, so `agent.ts` — which needs the leak to emit
 * `text-replace-tail` and take it back off the screen — called the finder and
 * wrote the slice again. Two implementations of one line, and the ten tests
 * were all on this one: breaking it went red, breaking the other left the
 * whole agent suite green.
 */
export function stripToolArgLeak(text: string): { kept: string; leak: string | null } {
  const leak = findToolArgLeak(text);
  return leak ? { kept: text.slice(0, text.length - leak.length), leak } : { kept: text, leak: null };
}
