/**
 * syntax-tint — tiny ANSI-only line-by-line tinter. Not a real
 * highlighter — just regex-painting common patterns (strings,
 * comments, numbers, language keywords) so /preview reads like code
 * instead of a monochrome block. Stays in the bridge layer because
 * cli-slash-commands.ts is the only consumer.
 *
 * Returns the input string with ANSI escape codes injected. Ink
 * `<Text>` re-emits these unchanged, which is fine for the notice
 * surface that prints each line.
 */

const ESC = '\x1b[';
const RESET = ESC + '0m';

// Colour palette — kept simple so it works on most 8-colour terminals.
const COL = {
  comment: ESC + '90m', // bright black / gray
  string: ESC + '32m',  // green
  number: ESC + '33m',  // yellow
  keyword: ESC + '35m', // magenta
  type: ESC + '36m',    // cyan
};

const KEYWORDS_BY_LANG: Record<string, string[]> = {
  ts: ['const', 'let', 'var', 'function', 'class', 'interface', 'type', 'import', 'export', 'return', 'if', 'else', 'for', 'while', 'switch', 'case', 'break', 'continue', 'throw', 'try', 'catch', 'finally', 'async', 'await', 'new', 'typeof', 'instanceof', 'extends', 'implements', 'public', 'private', 'protected', 'readonly', 'static', 'this', 'super', 'true', 'false', 'null', 'undefined'],
  js: ['const', 'let', 'var', 'function', 'class', 'import', 'export', 'return', 'if', 'else', 'for', 'while', 'switch', 'case', 'break', 'continue', 'throw', 'try', 'catch', 'finally', 'async', 'await', 'new', 'typeof', 'instanceof', 'extends', 'this', 'super', 'true', 'false', 'null', 'undefined'],
  py: ['def', 'class', 'return', 'if', 'elif', 'else', 'for', 'while', 'try', 'except', 'finally', 'with', 'as', 'import', 'from', 'lambda', 'async', 'await', 'True', 'False', 'None', 'self', 'pass', 'raise', 'yield', 'global', 'nonlocal'],
  go: ['package', 'import', 'func', 'var', 'const', 'type', 'struct', 'interface', 'return', 'if', 'else', 'for', 'range', 'switch', 'case', 'break', 'continue', 'go', 'defer', 'select', 'chan', 'map', 'true', 'false', 'nil'],
  rs: ['fn', 'let', 'mut', 'const', 'static', 'struct', 'enum', 'impl', 'trait', 'use', 'pub', 'mod', 'if', 'else', 'match', 'for', 'while', 'loop', 'return', 'break', 'continue', 'async', 'await', 'self', 'Self', 'true', 'false'],
  sh: ['if', 'then', 'else', 'fi', 'for', 'do', 'done', 'while', 'case', 'esac', 'function', 'return', 'export', 'local', 'readonly'],
};

export function detectLang(ext: string): string | null {
  const e = ext.toLowerCase().replace(/^\./, '');
  switch (e) {
    case 'ts': case 'tsx': return 'ts';
    case 'js': case 'jsx': case 'mjs': case 'cjs': return 'js';
    case 'py': return 'py';
    case 'go': return 'go';
    case 'rs': return 'rs';
    case 'sh': case 'bash': case 'zsh': return 'sh';
    default: return null;
  }
}

export function tint(line: string, lang: string | null): string {
  if (!lang) return line;
  const keywords = KEYWORDS_BY_LANG[lang] ?? [];

  let out = line;

  // Comments first so we don't paint strings inside them.
  if (lang === 'py' || lang === 'sh') {
    out = out.replace(/(^|\s)(#.*$)/g, (_m, pre, body) => `${pre}${COL.comment}${body}${RESET}`);
  } else {
    out = out.replace(/(\/\/.*$|\/\*[^*]*\*\/)/g, (_m, body) => `${COL.comment}${body}${RESET}`);
  }

  // Single- and double-quoted strings (very rough; doesn't handle
  // escapes/templates, but enough for a preview).
  out = out.replace(/(["'`])((?:\\.|(?!\1).)*)\1/g, (_m, q, body) => `${COL.string}${q}${body}${q}${RESET}`);

  // Numbers.
  out = out.replace(/\b(\d+(?:\.\d+)?)\b/g, `${COL.number}$1${RESET}`);

  // Keywords (whole-word).
  if (keywords.length > 0) {
    const re = new RegExp(`\\b(${keywords.join('|')})\\b`, 'g');
    out = out.replace(re, `${COL.keyword}$1${RESET}`);
  }

  return out;
}
