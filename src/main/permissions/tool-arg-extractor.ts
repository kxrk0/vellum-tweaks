/**
 * Extract the "first argument" from a tool's input object for rule matching.
 *
 * For Bash/PowerShell this produces 'git:status' from 'git status',
 * allowing rules like Bash(git:*) to match.
 * For file tools it's the file path; for WebFetch it's the URL.
 */
export function extractFirstArg(toolName: string, input: unknown): string | null {
  if (!input || typeof input !== 'object') return null;
  const i = input as Record<string, unknown>;

  switch (toolName) {
    // Shell — both the Claude-Code name and our canonical internal name.
    case 'Bash':
    case 'PowerShell':
    case 'execute_command': {
      const cmd = typeof i.command === 'string' ? i.command : '';
      const tokens = cmd.trim().split(/\s+/);
      const first = tokens[0] ?? '';
      const sub = tokens[1] ?? '';
      // Produce 'git:status' style for subcommand-bearing CLIs.
      return sub ? `${first}:${sub}` : first || null;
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

    default:
      return null;
  }
}
