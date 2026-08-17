/**
 * Read a string field out of tool-call arguments that are still streaming.
 *
 * `attempt_completion` carries the turn's whole answer in its `result`
 * argument, and arguments arrive as a partial JSON string. Reading it only
 * from the parsed final input meant the summary appeared in one piece however
 * smoothly everything before it had streamed — the one part of the turn the
 * user actually reads was the one part that never streamed.
 *
 * Returns what has arrived of the field so far, or null when its key has not
 * appeared yet. An escape sequence cut in half at the end is dropped rather
 * than guessed; it completes on the next chunk.
 */

interface StringToken {
  value: string;
  /** Index just past the closing quote, or the end of input if unterminated. */
  end: number;
  closed: boolean;
}

const ESCAPES: Record<string, string> = {
  n: '\n',
  t: '\t',
  r: '\r',
  b: '\b',
  f: '\f',
  '"': '"',
  '\\': '\\',
  '/': '/',
};

/** Read the JSON string starting at `quote` (which must index a `"`). */
function readString(json: string, quote: number): StringToken {
  let i = quote + 1;
  let value = '';
  while (i < json.length) {
    const ch = json[i]!;
    if (ch === '"') return { value, end: i + 1, closed: true };
    if (ch !== '\\') {
      value += ch;
      i++;
      continue;
    }
    const next = json[i + 1];
    if (next === undefined) break; // trailing backslash — wait for more
    if (next === 'u') {
      const hex = json.slice(i + 2, i + 6);
      if (hex.length < 4) break; // incomplete escape — wait for more
      const code = Number.parseInt(hex, 16);
      if (Number.isNaN(code)) break;
      value += String.fromCharCode(code);
      i += 6;
      continue;
    }
    value += ESCAPES[next] ?? next;
    i += 2;
  }
  return { value, end: json.length, closed: false };
}

export function partialStringField(json: string, field: string): string | null {
  let i = 0;
  // Walk string tokens in order rather than searching for the key literally:
  // a field whose own text contains `"result"` would otherwise be mistaken for
  // the key, and attempt_completion's other argument is a shell command.
  let expectValue = false;
  while (i < json.length) {
    const ch = json[i]!;
    if (ch !== '"') {
      // Anything other than the colon and whitespace between key and value
      // means the value is not a string — give up on this key.
      if (expectValue && ch !== ':' && !/\s/.test(ch)) expectValue = false;
      i++;
      continue;
    }
    const tok = readString(json, i);
    if (expectValue) return tok.value;
    if (!tok.closed) return null; // truncated key — nothing to report yet
    let j = tok.end;
    while (j < json.length && /\s/.test(json[j]!)) j++;
    if (json[j] === ':' && tok.value === field) expectValue = true;
    i = tok.end;
  }
  return null;
}
