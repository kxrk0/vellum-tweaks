/**
 * A tool call the model TYPED in its own chat-template syntax instead of
 * emitting through the API's tool channel.
 *
 * Gemma 4 through Ollama Cloud writes, in two shapes seen so far,
 *
 *   <tool_call:execute_command{command:<|">git log<|">,reason:<|">why<|">}<tool_call|>
 *   <call:write_to_file content:<|">…<|">,path:<|">index.html<|">/>
 *
 * into the text stream (user screenshots 2026-09-05 and 2026-09-06). The
 * provider hands it over as prose, the turn ends with nothing run, and the
 * model's next line is "which action should I retry?". Each call is fully
 * formed — name, arguments, delimiters — so it is executed as the call it
 * is, and the typed form leaves the transcript and the history. The second
 * screenshot had TWO calls with a sentence between them; the sentence is
 * kept, the calls go.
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
  /** What that segment becomes: the prose the model typed between calls. */
  replace: string;
  /** The text with the calls removed — `kept` prefix plus `replace`. */
  kept: string;
}

const QUOTE = '<|">';

/** Skip whitespace from `i`. */
function ws(body: string, i: number): number {
  while (i < body.length && /\s/.test(body[i]!)) i++;
  return i;
}

/**
 * Scan a bare (unquoted) value from `i`: to the next top-level `,` or one of
 * `stops`. Brackets nest; a `<|">…<|">` string inside is skipped whole, so
 * a bracket or comma in a title does not end the value early.
 */
function scanBare(body: string, i: number, stops: readonly string[]): number {
  let depth = 0;
  while (i < body.length) {
    if (body.startsWith(QUOTE, i)) {
      const close = body.indexOf(QUOTE, i + QUOTE.length);
      if (close === -1) return -1;
      i = close + QUOTE.length;
      continue;
    }
    if (depth === 0) {
      if (body[i] === ',') return i;
      for (const stop of stops) if (body.startsWith(stop, i)) return i;
    }
    const ch = body[i]!;
    if (ch === '[' || ch === '{') depth++;
    else if (ch === ']' || ch === '}') depth--;
    i++;
  }
  return i;
}

/**
 * A bare value is JSON at best; at worst it is the template's own dialect —
 * `<|">` strings and unquoted keys inside arrays and objects — which is
 * rewritten into JSON before parsing. Anything that still fails stays as the
 * raw text, which the tool's own validation then rejects with a message.
 */
function parseBare(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    /* not JSON as written */
  }
  const parts: string[] = [];
  let i = 0;
  while (i < raw.length) {
    const open = raw.indexOf(QUOTE, i);
    if (open === -1) { parts.push(raw.slice(i)); break; }
    const close = raw.indexOf(QUOTE, open + QUOTE.length);
    if (close === -1) { parts.push(raw.slice(i)); break; }
    parts.push(raw.slice(i, open), JSON.stringify(raw.slice(open + QUOTE.length, close)));
    i = close + QUOTE.length;
  }
  const quoted = parts.join('').replace(/([{,]\s*)([A-Za-z_][A-Za-z0-9_]*)\s*:/g, '$1"$2":');
  try {
    return JSON.parse(quoted);
  } catch {
    return raw;
  }
}

/**
 * Parse `key:VALUE(,key:VALUE)*` from `i` until one of `stops` at top level.
 * Returns the arguments and the index of the stop, or null when the text is
 * not an argument list.
 */
function parseArgs(body: string, i: number, stops: readonly string[]): { input: Record<string, unknown>; end: number } | null {
  const out: Record<string, unknown> = {};
  for (;;) {
    i = ws(body, i);
    for (const stop of stops) if (body.startsWith(stop, i)) return { input: out, end: i };
    if (i >= body.length) return null;
    const keyMatch = /^([A-Za-z_][A-Za-z0-9_]*)\s*:/.exec(body.slice(i));
    if (!keyMatch) return null;
    const key = keyMatch[1]!;
    i = ws(body, i + keyMatch[0].length);
    if (body.startsWith(QUOTE, i)) {
      const start = i + QUOTE.length;
      const end = body.indexOf(QUOTE, start);
      if (end === -1) return null;
      out[key] = body.slice(start, end);
      i = end + QUOTE.length;
    } else {
      const end = scanBare(body, i, stops);
      if (end === -1) return null;
      const raw = body.slice(i, end).trim();
      if (!raw) return null;
      out[key] = parseBare(raw);
      i = end;
    }
    i = ws(body, i);
    if (body[i] === ',') i++;
  }
}

const OPENERS = [
  { tag: '<tool_call:', afterName: '{', stops: ['}<tool_call|>'], closeLen: '}<tool_call|>'.length },
  { tag: '<call:', afterName: ' ', stops: ['/>'], closeLen: '/>'.length },
] as const;

interface Found {
  name: string;
  input: Record<string, unknown>;
  start: number;
  end: number;
}

function findCalls(text: string): Found[] | null {
  const found: Found[] = [];
  let i = 0;
  while (i < text.length) {
    let next = -1;
    let opener: (typeof OPENERS)[number] | null = null;
    for (const o of OPENERS) {
      const at = text.indexOf(o.tag, i);
      if (at !== -1 && (next === -1 || at < next)) { next = at; opener = o; }
    }
    if (next === -1 || !opener) break;
    const nameMatch = /^([A-Za-z_][A-Za-z0-9_]*)/.exec(text.slice(next + opener.tag.length));
    if (!nameMatch) { i = next + opener.tag.length; continue; }
    const name = nameMatch[1]!;
    let j = next + opener.tag.length + name.length;
    if (opener.afterName === '{') {
      if (text[j] !== '{') { i = j; continue; }
      j++;
    }
    const parsed = parseArgs(text, j, opener.stops);
    if (!parsed) { i = j; continue; }
    found.push({ name, input: parsed.input, start: next, end: parsed.end + opener.closeLen });
    i = parsed.end + opener.closeLen;
  }
  return found.length > 0 ? found : null;
}

export function extractTextualToolCalls(text: string, knownTools: ReadonlySet<string>): TextualToolCallLeak | null {
  const found = findCalls(text);
  if (!found) return null;
  if (found.some((f) => !knownTools.has(f.name))) return null;
  // The tail begins at the first call. What the model typed between and
  // after the calls is prose it meant to say; it survives, joined by lines.
  let start = found[0]!.start;
  while (start > 0 && /\s/.test(text[start - 1]!)) start--;
  const prose: string[] = [];
  for (let k = 0; k < found.length; k++) {
    const from = found[k]!.end;
    const to = k + 1 < found.length ? found[k + 1]!.start : text.length;
    const between = text.slice(from, to).trim();
    if (between) prose.push(between);
  }
  const replace = prose.length > 0 ? `\n${prose.join('\n')}` : '';
  const kept = text.slice(0, start) + replace;
  return {
    calls: found.map((f) => ({ name: f.name, input: f.input })),
    find: text.slice(start),
    replace,
    kept,
  };
}
