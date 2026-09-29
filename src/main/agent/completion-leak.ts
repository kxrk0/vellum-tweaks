/**
 * Some OpenAI-compatible models (the gpt-oss family in particular)
 * occasionally emit their `attempt_completion` call as literal JSON in the
 * text channel instead of a native tool call — the visible transcript then
 * ends with `{ "command_to_run": "", "result": "..." }`. Detect that exact
 * shape so the agent can strip it from the turn.
 *
 * Deliberately conservative to keep false positives out of legitimate
 * answers that contain JSON: only a standalone object at the very end of
 * the text, starting at a line head, outside any open ``` fence, whose keys
 * are exactly attempt_completion's schema (`result` required string,
 * `command_to_run` optional string), qualifies.
 *
 * The `strong` flag distinguishes the two shapes the caller treats very
 * differently. A bare `{ "result": "..." }` is ambiguous — it is a routine
 * thing for a coding model to emit on purpose (an API response, a requested
 * JSON answer) — so the caller only strips it in unambiguous positions.
 * A `command_to_run` key alongside `result`, with no other keys, is highly
 * specific to attempt_completion and effectively never appears in a genuine
 * answer, so `strong` leaks are safe to strip even mid-prose.
 */
export interface CompletionLeak {
  /** Exact suffix of the turn text to remove (separating whitespace included). */
  find: string;
  input: { result: string; command_to_run?: string };
  /** True when the `command_to_run` key was present (even if empty) — the
   *  two-key attempt_completion signature, safe to strip anywhere. */
  strong: boolean;
}

/** The rewrite the agent should apply when a strong leak is found: `find`
 *  is the exact trailing segment to remove, `replace` is what goes in its
 *  place, and `rebuilt` is the whole corrected turn text. */
export interface CompletionSalvage {
  find: string;
  replace: string;
  rebuilt: string;
}

/**
 * Decide how to repair a turn whose text ends with a leaked
 * attempt_completion JSON. Returns null to leave the text untouched — either
 * there is no leak, the leak is only a bare {result} (too ambiguous to strip
 * safely), or stripping it would empty the turn (which must never happen: an
 * empty assistant turn is not appended, breaking provider strict-alternation
 * on the next send). Otherwise returns the exact rewrite to apply.
 */
export function salvageCompletionLeak(full: string): CompletionSalvage | null {
  const leak = extractCompletionLeak(full);
  if (!leak || !leak.strong) return null;
  const remainder = full.slice(0, full.length - leak.find.length);
  const hasProse = remainder.trim().length > 0;
  const resultText = leak.input.result.trim();
  const parts: string[] = [];
  // Re-show the result unless the prose already states it (the common case:
  // the model both wrote the answer and echoed it into result).
  if (resultText && !remainder.includes(resultText)) parts.push(resultText);
  // Surface a non-empty command as a fenced suggestion, mirroring the native
  // attempt_completion card's Run/Copy affordance.
  if (leak.input.command_to_run) parts.push('`' + leak.input.command_to_run + '`');
  if (!hasProse && parts.length === 0) return null;
  const replace = parts.length > 0 ? (hasProse ? '\n\n' : '') + parts.join('\n\n') : '';
  return { find: leak.find, replace, rebuilt: remainder + replace };
}

export function extractCompletionLeak(text: string): CompletionLeak | null {
  // The leak can arrive inside a ```json fence — gpt-oss wrote a
  // "Completed" heading and the two-key object as a code block (user
  // screenshot 2026-09-02). When the fence closes the message and the object
  // is the strong signature, the fence is part of the leak.
  const fenced = /\}\s*\n[ \t]{0,3}```[ \t]*$/.test(text);
  if (fenced) {
    const closeAt = text.lastIndexOf('```');
    const body = text.slice(0, closeAt);
    const openers = [...body.matchAll(/(?:^|\n)[ \t]{0,3}```[^\n]*\n/g)];
    const open = openers[openers.length - 1];
    if (!open || open.index === undefined) return null;
    const insideStart = open.index + open[0].length;
    const inside = body.slice(insideStart).replace(/\s+$/, '');
    // The fence body is parsed on its own so the fence-parity rule below does
    // not see the opener it sits in; the object must be the whole body.
    const inner = extractCompletionLeak(inside);
    if (!inner || !inner.strong || inner.find.trim() !== inside.trim()) return null;
    // A block introduced with a colon ("Example:", "The call looks like:") is
    // content the model is SHOWING; the leak follows a heading or a sentence
    // ("**Tamamlandı**", "I scanned the project.") and is not introduced.
    if (/:\s*$/.test(body.slice(0, open.index))) return null;
    let start = open.index + (open[0].startsWith('\n') ? 1 : 0);
    while (start > 0 && /\s/.test(text[start - 1]!)) start--;
    return { find: text.slice(start), input: inner.input, strong: true };
  }
  if (!/\}\s*$/.test(text)) return null;
  // Scan candidate `{` positions nearest-to-end first so the smallest
  // trailing object that parses wins — never strips more prose than needed.
  for (let i = text.length - 1; i >= 0; i--) {
    if (text[i] !== '{') continue;
    const before = text.slice(0, i);
    // Must sit at a line head (only blanks between the newline and the `{`).
    if (!/(?:^|\n)[ \t]*$/.test(before)) continue;
    // Inside an unclosed ``` fence → the model is quoting code, not leaking.
    // Count only fence markers that open a line (CommonMark requires a fence
    // to start its line, up to 3 leading spaces); an inline "```" mentioned
    // in prose must not flip the parity.
    if ((before.match(/(?:^|\n)[ \t]{0,3}```/g)?.length ?? 0) % 2 === 1) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(text.slice(i));
    } catch {
      continue;
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) continue;
    const obj = parsed as Record<string, unknown>;
    if (typeof obj['result'] !== 'string') continue;
    if (!Object.keys(obj).every((k) => k === 'result' || k === 'command_to_run')) continue;
    if ('command_to_run' in obj && typeof obj['command_to_run'] !== 'string') continue;
    // Extend the strip backwards over the whitespace separating the JSON
    // from the prose so no dangling blank gap is left behind.
    let start = i;
    while (start > 0 && /\s/.test(text[start - 1]!)) start--;
    const input: CompletionLeak['input'] = { result: obj['result'] };
    const cmd = obj['command_to_run'];
    if (typeof cmd === 'string' && cmd.trim().length > 0) input.command_to_run = cmd;
    return { find: text.slice(start), input, strong: 'command_to_run' in obj };
  }
  return null;
}

/**
 * The closing tools whose text arguments a model wraps in its own tags.
 *
 * Models trained on Cline's XML tool format carry it into native calls:
 * deepseek-flash sent attempt_completion `{"result": "…hangisiyse ona göre
 * başlayayım.</result>\n"}`, and the chat showed the stray `</result>` (user
 * screenshot 2026-09-29). Only these two tools, because their arguments are
 * prose the user reads; a file's `content` may end in a real `</content>`.
 */
const CLOSING_TOOL_TEXT_ARGS: Record<string, readonly string[]> = {
  attempt_completion: ['result', 'command_to_run'],
  ask_followup_question: ['question'],
};

/**
 * Remove a `<name>` the argument opens with and a `</name>` it closes with,
 * where `name` is the argument's own. Only at the string's two ends, only the
 * argument's own tag name, and every other field is left as it came.
 */
export function unwrapClosingToolArgs(toolName: string, input: Record<string, unknown>): Record<string, unknown> {
  const fields = CLOSING_TOOL_TEXT_ARGS[toolName];
  if (!fields) return input;
  let out: Record<string, unknown> | null = null;
  for (const field of fields) {
    const value = input[field];
    if (typeof value !== 'string') continue;
    const unwrapped = value
      .replace(new RegExp(`^\\s*<${field}>[ \\t]*\\n?`), '')
      .replace(new RegExp(`\\n?[ \\t]*</${field}>\\s*$`), '');
    if (unwrapped === value) continue;
    out ??= { ...input };
    out[field] = unwrapped.trim();
  }
  return out ?? input;
}
