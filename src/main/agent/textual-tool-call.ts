/**
 * A tool call the model TYPED in its own chat-template syntax instead of
 * emitting through the API's tool channel.
 *
 * Gemma 4 through Ollama Cloud writes
 *
 *   <tool_call:execute_command{command:<|">git log --oneline<|">,reason:<|">why<|">}<tool_call|>
 *
 * into the text stream (user screenshots 2026-09-05, twice in one chat). The
 * provider hands it over as prose, the turn ends with nothing run, and the
 * model's next line is "which action should I retry?". The call is fully
 * formed — name, arguments, delimiters — so it is executed as the call it
 * is, and the typed form leaves the transcript and the history.
 *
 * Only names the registry knows are taken; anything else stays as the text
 * it was, since stripping prose on a guess is worse than a leaked call.
 */

export interface TextualToolCall {
  name: string;
  input: Record<string, unknown>;
}

export interface TextualToolCallLeak {
  calls: TextualToolCall[];
  /** The exact trailing segment of the text that held the calls. */
  find: string;
  /** The text with that segment removed. */
  kept: string;
}

const STRING_OPEN = '<|">';
const STRING_CLOSE = '<|">';

/** Parse `key:VALUE(,key:VALUE)*` where VALUE is a `<|">…<|">` string or a bare JSON value. */
function parseArgs(body: string): Record<string, unknown> | null {
  const out: Record<string, unknown> = {};
  let i = 0;
  const skipWs = (): void => { while (i < body.length && /\s/.test(body[i]!)) i++; };
  while (i < body.length) {
    skipWs();
    if (i >= body.length) break;
    const keyMatch = /^([A-Za-z_][A-Za-z0-9_]*)\s*:/.exec(body.slice(i));
    if (!keyMatch) return null;
    const key = keyMatch[1]!;
    i += keyMatch[0].length;
    skipWs();
    if (body.startsWith(STRING_OPEN, i)) {
      const start = i + STRING_OPEN.length;
      const end = body.indexOf(STRING_CLOSE, start);
      if (end === -1) return null;
      out[key] = body.slice(start, end);
      i = end + STRING_CLOSE.length;
    } else {
      // A bare value runs to the next top-level comma; brackets nest.
      let depth = 0;
      let j = i;
      for (; j < body.length; j++) {
        const ch = body[j]!;
        if (ch === '[' || ch === '{') depth++;
        else if (ch === ']' || ch === '}') depth--;
        else if (ch === ',' && depth === 0) break;
      }
      const raw = body.slice(i, j).trim();
      if (!raw) return null;
      try {
        out[key] = JSON.parse(raw);
      } catch {
        out[key] = raw;
      }
      i = j;
    }
    skipWs();
    if (body[i] === ',') i++;
  }
  return out;
}

const CALL_RE = /<tool_call:([A-Za-z_][A-Za-z0-9_]*)\{([\s\S]*?)\}<tool_call\|>/g;

export function extractTextualToolCalls(text: string, knownTools: ReadonlySet<string>): TextualToolCallLeak | null {
  CALL_RE.lastIndex = 0;
  const calls: TextualToolCall[] = [];
  let first = -1;
  let last = -1;
  let m: RegExpExecArray | null;
  while ((m = CALL_RE.exec(text)) !== null) {
    const name = m[1]!;
    if (!knownTools.has(name)) return null;
    const input = parseArgs(m[2]!);
    if (!input) return null;
    calls.push({ name, input });
    if (first === -1) first = m.index;
    last = m.index + m[0].length;
  }
  if (calls.length === 0) return null;
  // Everything after the last call must be blank: the calls are the tail, and
  // the renderer repairs a tail. A call followed by prose is left alone.
  if (text.slice(last).trim() !== '') return null;
  let start = first;
  while (start > 0 && /\s/.test(text[start - 1]!)) start--;
  return { calls, find: text.slice(start), kept: text.slice(0, start) };
}
