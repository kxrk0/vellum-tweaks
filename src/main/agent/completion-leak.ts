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
 */
export interface CompletionLeak {
  /** Exact suffix of the turn text to remove (separating whitespace included). */
  find: string;
  input: { result: string; command_to_run?: string };
}

export function extractCompletionLeak(text: string): CompletionLeak | null {
  if (!/\}\s*$/.test(text)) return null;
  // Scan candidate `{` positions nearest-to-end first so the smallest
  // trailing object that parses wins — never strips more prose than needed.
  for (let i = text.length - 1; i >= 0; i--) {
    if (text[i] !== '{') continue;
    const before = text.slice(0, i);
    // Must sit at a line head (only blanks between the newline and the `{`).
    if (!/(?:^|\n)[ \t]*$/.test(before)) continue;
    // Inside an unclosed ``` fence → the model is quoting code, not leaking.
    if (((before.match(/```/g) ?? []).length) % 2 === 1) continue;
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
    return { find: text.slice(start), input };
  }
  return null;
}
