/**
 * The pure half of a fenced code block's chrome: what its language is called
 * on the label, and — for a shell block — which lines were typed at a prompt.
 * `chat/MarkdownCodeBlock.tsx` draws what these return.
 */

/** How a language is written on the block's label: the name its own
 *  documentation uses, not the grammar id. */
const LANG_LABELS: Record<string, string> = {
  typescript: 'TypeScript',
  tsx: 'TSX',
  javascript: 'JavaScript',
  jsx: 'JSX',
  json: 'JSON',
  html: 'HTML',
  css: 'CSS',
  scss: 'SCSS',
  shellscript: 'Shell',
  bash: 'Bash',
  powershell: 'PowerShell',
  python: 'Python',
  rust: 'Rust',
  go: 'Go',
  java: 'Java',
  sql: 'SQL',
  markdown: 'Markdown',
  yaml: 'YAML',
  toml: 'TOML',
  diff: 'Diff',
  dockerfile: 'Dockerfile',
  cmd: 'Command Prompt',
  bat: 'Batch',
  console: 'Console',
};

/**
 * The label for a block: the known name of the resolved grammar, else the
 * fence's own word as written, else nothing — a bare fence names no language
 * and the label does not invent one.
 */
export function langLabel(resolved: string | null, raw: string | undefined): string | null {
  if (resolved && LANG_LABELS[resolved]) return LANG_LABELS[resolved]!;
  const word = raw?.trim();
  if (!word || /^(text|txt|plain|plaintext)$/i.test(word)) return null;
  return LANG_LABELS[word.toLowerCase()] ?? word;
}

/** The prompt a shell block's commands were typed at, or null when the fence
 *  is not a shell. PowerShell and cmd answer with `>`, the POSIX shells `$`. */
export function shellPromptOf(lang: string | undefined): '$' | '>' | null {
  const l = lang?.trim().toLowerCase();
  if (!l) return null;
  if (['bash', 'sh', 'shell', 'shellscript', 'zsh', 'fish'].includes(l)) return '$';
  if (['powershell', 'ps', 'ps1', 'pwsh', 'cmd', 'bat'].includes(l)) return '>';
  return null;
}

export type ShellLine = 'command' | 'bare';

/** A block that is a program rather than a session: a shebang, or control flow
 *  a person does not type one line at a time. Its lines get no prompts. */
const SCRIPT_SHAPE = /^#!|^\s*(if|for|while|until|case|function|foreach|switch|param)\b|\)\s*\{\s*$/m;
const HEREDOC = /<<-?\s*['"]?([A-Za-z_][\w]*)['"]?/;

/**
 * Which lines of a shell block were typed at a prompt.
 *
 * `command` is a line a person entered: it starts at column 0 and is not a
 * comment, a blank, the continuation of the line above (a trailing `\`, or
 * PowerShell's backtick), or the body of a heredoc. Everything else is `bare`
 * and takes the prompt's width with no prompt in it, so the text still lines
 * up. A block shaped like a script is `bare` throughout: prompts on a
 * program's lines would say it was typed, which it was not.
 */
export function shellLineKinds(code: string): ShellLine[] {
  const lines = code.replace(/\r\n?/g, '\n').split('\n');
  if (SCRIPT_SHAPE.test(code)) return lines.map(() => 'bare');
  const out: ShellLine[] = [];
  let continues = false;
  let heredocEnd: string | null = null;
  for (const line of lines) {
    if (heredocEnd !== null) {
      out.push('bare');
      if (line.trim() === heredocEnd) heredocEnd = null;
      continue;
    }
    const isCommand = !continues && line.trim() !== '' && !/^\s/.test(line) && !line.startsWith('#');
    out.push(isCommand ? 'command' : 'bare');
    continues = /(\\|`)\s*$/.test(line);
    const doc = HEREDOC.exec(line);
    if (doc && !line.startsWith('#')) heredocEnd = doc[1]!;
  }
  return out;
}
