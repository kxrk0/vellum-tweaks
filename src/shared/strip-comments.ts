/**
 * Remove comments from TypeScript source, for the gates that read code.
 *
 * Five test files search source text for wiring a unit test cannot reach —
 * which deps an Agent is handed, whether a shutdown hands its shells back,
 * whether a channel has a door. Every one of them strips comments first,
 * because a gate a sentence can satisfy is not a gate: the paragraph above a
 * call names the very symbol the gate is looking for.
 *
 * They all did it with two regexes, `/\*[\s\S]*?\*\/` then `//[^\n]*`, and
 * that is wrong in a way that fails SILENTLY and in the direction that hides
 * bugs. A `/*` inside a line comment or a string opens a block comment the
 * author never wrote, and everything to the next `*\/` disappears. Not
 * hypothetical: `agent-bridge.ts` has a line comment naming
 * `.vellum/recipes/*.json`, and that one `/*` swallowed **4,852 characters**
 * — the whole `AgentDeps` literal among them, so a gate asking whether the
 * REPL passes `claudemd` was reading a file in which it does not appear.
 * Measured across `src`: **115 of 775 files** lose code this way, up to 16 KB
 * in `cli-slash-commands.ts`.
 *
 * Three designs were measured before this one, and each failure is the
 * reason for a rule here.
 *
 * LINE BY LINE, because a `'` or `"` string cannot contain a newline in
 * JavaScript — so tracking quotes within a line is not an approximation, it
 * is the language. A whole-file scanner carried quote state across lines, and
 * one mis-paired quote left it reading thousands of characters as a string.
 * Only a block comment and a template literal legitimately span lines, and
 * only those two carry.
 *
 * REGEX LITERALS, because `agent-bridge.ts` contains
 * `.replace(/[\`*_>#-]+/g, '')` — a backtick inside a character class. To a
 * scanner that does not know regexes that opens a template literal which
 * never closes, and twelve real line comments after it survived into a
 * gate's input. One unpaired backtick in one file was enough; a `'` in a
 * regex would do the same. Whether a `/` starts a regex is decided by the
 * previous meaningful character, which is the usual rule and is right for
 * every case in this tree.
 *
 * What is left: a `//` inside a multi-line template literal is treated as a
 * comment. It is rare, and the failure is the SAFE direction — a gate loses
 * text it should have kept, so it fails loudly rather than passing on prose.
 *
 * Strings and regexes are KEPT, only never misread: a gate may legitimately
 * match a path, a channel name or a pattern.
 */

/** After these, a `/` begins a regex rather than a division. */
const REGEX_MAY_FOLLOW = new Set([
  '(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';', '+', '-', '*', '%',
  '<', '>', '~', '^', '\n', '',
]);

/** End of a regex literal starting at `open`, or -1 if it does not end on this line. */
function regexEnd(line: string, open: number): number {
  let inClass = false;
  for (let i = open + 1; i < line.length; i += 1) {
    const c = line[i]!;
    if (c === '\\') {
      i += 1;
      continue;
    }
    if (inClass) {
      if (c === ']') inClass = false;
      continue;
    }
    if (c === '[') {
      inClass = true;
      continue;
    }
    if (c === '/') return i;
  }
  return -1;
}

export function stripComments(src: string): string {
  const out: string[] = [];
  let inBlock = false;
  let inTemplate = false;

  for (const line of src.split('\n')) {
    let kept = '';
    let i = 0;
    let quote: string | null = null;
    /** Last meaningful character emitted in code state — decides regex vs divide. */
    let prev = '';

    while (i < line.length) {
      const c = line[i]!;
      const d = line[i + 1];

      if (inBlock) {
        if (c === '*' && d === '/') {
          inBlock = false;
          i += 2;
          continue;
        }
        i += 1;
        continue;
      }

      if (inTemplate) {
        if (c === '\\') {
          kept += line.slice(i, i + 2);
          i += 2;
          continue;
        }
        kept += c;
        i += 1;
        if (c === '`') inTemplate = false;
        continue;
      }

      if (quote) {
        if (c === '\\') {
          kept += line.slice(i, i + 2);
          i += 2;
          continue;
        }
        kept += c;
        i += 1;
        if (c === quote) quote = null;
        continue;
      }

      if (c === '/' && d === '/') break; // the rest of the line is a comment
      if (c === '/' && d === '*') {
        inBlock = true;
        i += 2;
        continue;
      }
      if (c === '/' && REGEX_MAY_FOLLOW.has(prev)) {
        const end = regexEnd(line, i);
        if (end > 0) {
          kept += line.slice(i, end + 1);
          i = end + 1;
          prev = '/';
          continue;
        }
        // No closing slash on this line: a division, or a `/` in something
        // this does not model. Either way it is one character, not a state.
      }
      if (c === '`') {
        inTemplate = true;
        kept += c;
        i += 1;
        prev = '`';
        continue;
      }
      if (c === '"' || c === "'") {
        quote = c;
        kept += c;
        i += 1;
        prev = c;
        continue;
      }

      kept += c;
      i += 1;
      if (c.trim()) prev = c;
    }

    // A `'` or `"` left open at the end of a line was never a string.
    // Nothing carries over, which is the point: a stray quote costs one
    // line, never the rest of the file.
    out.push(kept);
  }

  return out.join('\n');
}
