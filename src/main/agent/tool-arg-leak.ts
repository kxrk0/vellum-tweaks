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

/**
 * The exact trailing segment to remove, or null when nothing qualifies.
 * Includes the whitespace that separated it from the prose above.
 */
export function findToolArgLeak(text: string): string | null {
  const trimmedEnd = text.replace(/\s+$/, '');
  if (!trimmedEnd.endsWith('}')) return null;

  const open = trimmedEnd.lastIndexOf('{');
  if (open === -1) return null;
  // Must start a line: an object closing a sentence is prose, not a call.
  const lineStart = trimmedEnd.lastIndexOf('\n', open) + 1;
  if (trimmedEnd.slice(lineStart, open).trim() !== '') return null;
  if (insideFence(trimmedEnd, open)) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmedEnd.slice(open));
  } catch {
    return null;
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

/** The text with a leaked tool call removed, or the input unchanged. */
export function stripToolArgLeak(text: string): string {
  const leak = findToolArgLeak(text);
  return leak ? text.slice(0, text.length - leak.length) : text;
}
