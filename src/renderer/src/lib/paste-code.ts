/**
 * Is a pasted block CODE?
 *
 * The composer fences a pasted block so the model sees structure instead of a
 * smeared blob. The old test was "does the text contain any of `{}();`, or a
 * line that begins with an indent, or a line with an `=` in it" — one match
 * anywhere in the whole paste was enough. English prose contains parentheses,
 * so pasting a paragraph of instructions came back wrapped in a code fence,
 * with a stray ``` sitting under it (user screenshot 2026-09-14).
 *
 * The fix is to stop asking whether a symbol APPEARS and start asking what
 * the lines mostly ARE. Code is a majority of code-shaped lines; a page of
 * instructions is a majority of sentences, whatever punctuation it happens to
 * carry.
 */

/** Shortest paste worth fencing. Below this the fence is more noise than the text. */
const MIN_CHARS = 80;
/** A fence wants a block, not a wrapped sentence. */
const MIN_LINES = 3;
/** Code-shaped lines must be at least this much of the block. */
const CODE_SHARE = 0.5;
/** …and sentences at most this much of it. */
const PROSE_SHARE = 0.3;

/** A line that ends the way a statement ends, or opens the way a block opens. */
const CODE_TAIL = /[{};,)\]]\s*$/;
/** A line that is a declaration, an import, or a preprocessor directive. */
const CODE_HEAD =
  /^\s*(?:import|from|export|const|let|var|function|class|interface|type|enum|struct|impl|fn|def|func|package|using|namespace|public|private|protected|static|async|await|return|if|else|for|while|switch|case|try|catch|throw|#include|#define|#pragma|@\w+)\b/;
/** Operators that do not occur in prose. */
const CODE_OPS = /(?:=>|->|::|===|!==|\|\||&&|\+\+|--|\*\*|<\/?[a-zA-Z][\w-]*>)/;
/** `name = value`, `key: value`, `obj.prop(…)` — the shape of an assignment. */
const CODE_ASSIGN = /^\s*[\w$.[\]'"-]+\s*(?:[:=]\s*\S|\()/;

/** A sentence: several words, ending in sentence punctuation, no code tail. */
const PROSE_TAIL = /[.!?:]["')\]]?\s*$/;

function isCodeLine(line: string): boolean {
  if (CODE_HEAD.test(line)) return true;
  if (CODE_OPS.test(line)) return true;
  if (CODE_TAIL.test(line)) return true;
  // An indented line carrying a symbol — the body of a block.
  if (/^[ \t]{2,}\S/.test(line) && /[^\w\s,.'"?!-]/.test(line)) return true;
  return CODE_ASSIGN.test(line) && !/^\s*\w+(?:\s+\w+){3,}/.test(line);
}

function isProseLine(line: string): boolean {
  const words = line.trim().split(/\s+/);
  if (words.length < 5) return false;
  if (CODE_TAIL.test(line) || CODE_OPS.test(line) || CODE_HEAD.test(line)) return false;
  return PROSE_TAIL.test(line);
}

export function looksLikeCode(text: string): boolean {
  if (text.length < MIN_CHARS) return false;
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < MIN_LINES) return false;

  // A shebang is not a hint, it is a declaration: the block is a script.
  if (/^#!/.test(lines[0] ?? '')) return true;

  let code = 0;
  let prose = 0;
  for (const line of lines) {
    if (isProseLine(line)) prose += 1;
    else if (isCodeLine(line)) code += 1;
  }
  if (prose / lines.length > PROSE_SHARE) return false;
  return code >= 2 && code / lines.length >= CODE_SHARE;
}

/**
 * A crude language for the fence marker.
 *
 * Shiki and every markdown renderer ignore a specifier they do not know, so an
 * off-by-one costs nothing; being wrong about WHETHER to fence costs the paste.
 */
export function guessFenceLang(text: string): string {
  if (/\b(import|from|const|let|var|function|class|interface|type|enum|export|async|await)\b/.test(text)) {
    return /\bjsx|tsx|<[A-Z]\w+/.test(text) ? 'tsx' : 'ts';
  }
  if (/^\s*def |->/m.test(text)) return 'py';
  if (/^\s*func \w|package main/m.test(text)) return 'go';
  if (/^\s*fn \w|impl |let mut/m.test(text)) return 'rs';
  if (/^#!\/|^\s*echo \b/m.test(text)) return 'sh';
  return '';
}
