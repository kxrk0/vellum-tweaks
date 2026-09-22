/**
 * Extract the "first argument" from a tool's input object for rule matching.
 *
 * For Bash/PowerShell this produces 'git:status' from 'git status',
 * allowing rules like Bash(git:*) to match.
 * For file tools it's the file path; for WebFetch it's the URL.
 */

/** Shell tool names, in every spelling the harness answers to. */
const SHELL_TOOLS = new Set(['Bash', 'PowerShell', 'execute_command']);

export function isShellTool(toolName: string): boolean {
  return SHELL_TOOLS.has(toolName);
}

/**
 * Split a command line into the commands it will actually run.
 *
 * `first:second` over the WHOLE string describes one command, and the model
 * almost never sends one: `cd app && npm test` is the shape it reaches for on
 * every other turn. Read as a single command that is `cd:app`, which means a
 * rule the user wrote to deny `npm:*` — or to allow it without a prompt — was
 * deciding about the wrong program. Prefixing anything at all defeated it, and
 * `cd . && <denied>` is not an exotic bypass, it is how the model types.
 *
 * Quote-aware, because the naive split is the classic mistake here: the `&&`
 * inside `echo "a && b"` is text, and splitting on it invents a command called
 * `b"` that was never going to run.
 *
 * Substitution boundaries (`$(`, backtick, subshell parens) count as
 * separators too — what is inside them runs.
 */
export function splitShellSegments(command: string): string[] {
  const out: string[] = [];
  let buf = '';
  let quote: '"' | "'" | null = null;

  const flush = (): void => {
    const s = buf.trim();
    if (s) out.push(s);
    buf = '';
  };

  for (let i = 0; i < command.length; i++) {
    const c = command[i]!;

    if (quote) {
      // Inside single quotes a backslash is literal; inside double quotes it escapes.
      if (c === '\\' && quote === '"' && i + 1 < command.length) {
        buf += c + command[i + 1]!;
        i++;
        continue;
      }
      if (c === quote) quote = null;
      buf += c;
      continue;
    }

    if (c === '"' || c === "'") {
      quote = c;
      buf += c;
      continue;
    }
    if (c === '\\' && i + 1 < command.length) {
      buf += c + command[i + 1]!;
      i++;
      continue;
    }
    if (c === '$' && command[i + 1] === '(') {
      flush();
      i++;
      continue;
    }
    if (c === '&' || c === '|' || c === ';' || c === '\n' || c === '`' || c === '(' || c === ')') {
      flush();
      // `&&` and `||` are two characters; the second would only flush an empty buffer.
      continue;
    }
    buf += c;
  }
  flush();
  return out;
}

/**
 * Every rule-matching key a command line produces — one per command it runs.
 * `cd app && npm test` yields `['cd:app', 'npm:test']`.
 */
export function shellRuleArgs(command: string): string[] {
  const keys: string[] = [];
  for (const seg of splitShellSegments(command)) {
    const tokens = seg.split(/\s+/).filter(Boolean);
    // The command is not always the first token, and the engine judges
    // EVERY command in the line — so a token that is not one has to be
    // stepped over or the command behind it is invisible to a deny.
    let at = 0;
    // `{ cmd; }` — the brace is the group. `(` and `)` are separators in
    // splitShellSegments and `{` deliberately is not: `find . -exec rm
    // {} \;` is an ordinary command and splitting on braces would make
    // noise keys out of it.
    if (tokens[at] === '{') at++;
    // `FOO=1 cmd` — a leading assignment is the environment.
    while (at < tokens.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[at]!)) at++;
    const first = tokens[at] ?? '';
    if (!first || first === '}') continue;
    const sub = tokens[at + 1] ?? '';
    keys.push(sub ? `${first}:${sub}` : first);
  }
  return keys;
}
export function extractFirstArg(toolName: string, input: unknown): string | null {
  if (!input || typeof input !== 'object') return null;
  const i = input as Record<string, unknown>;

  switch (toolName) {
    // Shell — both the Claude-Code name and our canonical internal name.
    case 'Bash':
    case 'PowerShell':
    case 'execute_command': {
      const cmd = typeof i.command === 'string' ? i.command : '';
      // The leading command, for display and for callers that want one key.
      // Rule matching uses `shellRuleArgs` — every command in the line.
      return shellRuleArgs(cmd)[0] ?? null;
    }

    // File tools — Claude-Code names + canonical snake_case names.
    case 'Read':
    case 'Edit':
    case 'Write':
    case 'NotebookEdit':
    case 'read_file':
    case 'write_to_file':
    case 'replace_in_file':
      if (typeof i.file_path === 'string') return i.file_path;
      if (typeof i.path === 'string') return i.path;
      return null;

    case 'Grep':
    case 'Glob':
    case 'list_files':
    case 'search_files':
      return typeof i.path === 'string' ? i.path : null;

    case 'WebFetch':
    case 'web_fetch_markdown':
    case 'web_fetch':
      return typeof i.url === 'string' ? i.url : null;

    // The ACTION, because that is what a user would write a rule about. The
    // tool reads other chats, steers them and — since 2026-09-22 — deletes
    // them, and only the last of those is worth denying: `sessions(delete)`
    // is the pattern. Without this the extractor answered null and no rule
    // could match any of it.
    case 'sessions':
      return typeof i.action === 'string' ? i.action : null;

    default:
      return null;
  }
}
