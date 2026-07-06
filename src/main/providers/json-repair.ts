/**
 * Best-effort repair for malformed tool-call JSON from weaker models.
 *
 * OSS models over OpenAI-compatible servers (gpt-oss, distills, qwen)
 * regularly emit arguments that ALMOST parse: wrapped in a ```json fence,
 * a trailing comma before }, or cut off mid-object by the output cap.
 * Instead of handing the tool `{__invalidJson: "..."}` (a guaranteed
 * failure + a retry round-trip), try the cheap, safe repairs first.
 *
 * Deliberately conservative: no single-quote conversion, no key quoting —
 * those rewrite string CONTENT as easily as syntax. Every repair is
 * validated by JSON.parse before being accepted.
 */

export function tryRepairJson(raw: string): Record<string, unknown> | null {
  const candidates: string[] = [];
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // 1. Strip a markdown fence (```json ... ``` or ``` ... ```).
  const fence = /^```(?:json)?\s*\n?([\s\S]*?)\n?```\s*$/.exec(trimmed);
  if (fence?.[1]) candidates.push(fence[1].trim());

  // 2. Substring from the first `{` to the last `}` — models sometimes
  //    prepend prose ("Here are the arguments: {...}").
  const first = trimmed.indexOf('{');
  const last = trimmed.lastIndexOf('}');
  if (first >= 0 && last > first) candidates.push(trimmed.slice(first, last + 1));

  // 3. The raw string itself (for the comma/truncation passes below).
  candidates.push(trimmed);

  for (const base of candidates) {
    // a) As-is (a fence-stripped or substring candidate may just parse).
    const direct = parseObject(base);
    if (direct) return direct;

    // b) Trailing commas before a closing brace/bracket.
    const noTrailing = base.replace(/,\s*([}\]])/g, '$1');
    const commaFixed = parseObject(noTrailing);
    if (commaFixed) return commaFixed;

    // c) Truncated output — close an unterminated string, then balance
    //    brackets in stack order.
    const completed = completeTruncated(noTrailing);
    if (completed) {
      const done = parseObject(completed);
      if (done) return done;
    }
  }
  return null;
}

function parseObject(s: string): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(s);
    return v !== null && typeof v === 'object' && !Array.isArray(v)
      ? (v as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** Close an unterminated trailing string and append missing closers in
 *  stack order. Returns null when the text isn't even bracket-openable. */
function completeTruncated(s: string): string | null {
  const stack: string[] = [];
  let inString = false;
  let escaped = false;
  for (const ch of s) {
    if (escaped) { escaped = false; continue; }
    if (ch === '\\') { escaped = true; continue; }
    if (ch === '"') { inString = !inString; continue; }
    if (inString) continue;
    if (ch === '{') stack.push('}');
    else if (ch === '[') stack.push(']');
    else if (ch === '}' || ch === ']') {
      if (stack[stack.length - 1] !== ch) return null; // mismatched — unrepairable
      stack.pop();
    }
  }
  if (stack.length === 0 && !inString) return null; // nothing to complete
  let out = s;
  if (inString) out += '"';
  // A dangling `"key":` or trailing comma after string-closing breaks the
  // balance pass — trim a trailing comma/colon before closing.
  out = out.replace(/[,:]\s*$/, (m) => (m.trim() === ':' ? ':null' : ''));
  while (stack.length > 0) out += stack.pop();
  return out;
}
