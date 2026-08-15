/**
 * Canonical tool-name aliasing.
 *
 * Different model families emit different names for the same tool —
 * Anthropic's Claude Code uses `Read` / `Write` / `Edit` / `Bash`, while
 * Cline / Roo and our own catalogue use snake_case (`read_file`,
 * `write_to_file`, `replace_in_file`, `execute_command`). Everything
 * downstream (tool lookup, permission rules, argument extraction) must
 * agree on ONE canonical name, otherwise a deny rule keyed to `Bash`
 * silently fails to match a call the model emitted as `execute_command`.
 *
 * Sources covered:
 *   - Anthropic Claude Code: Read, Write, Edit, Bash, Glob, Grep, WebFetch, WebSearch
 *   - Cline / Roo Code: replace_in_file (already matches), browser_action
 *   - OpenAI tool-use convention: shell, file_read, file_write
 */
export const TOOL_ALIASES: Record<string, string> = {
  // Anthropic Claude Code names
  Read: 'read_file',
  Write: 'write_to_file',
  Edit: 'replace_in_file',
  Bash: 'execute_command',
  Glob: 'list_files',
  Grep: 'search_files',
  WebFetch: 'web_fetch_markdown',
  WebSearch: 'web_search',
  // TodoWrite is the task plan, not a memory write — it pointed at
  // save_to_memory, so a model following Claude Code's naming silently filed
  // its plan as a memory entry and the plan surface stayed empty.
  TodoWrite: 'update_plan',
  Task: 'new_task',
  Skill: 'run_skill',
  // OpenAI / generic shell-style aliases
  shell: 'execute_command',
  file_read: 'read_file',
  file_write: 'write_to_file',
  file_edit: 'replace_in_file'
};

/** Resolve any model-emitted or user-written tool name to its canonical form. */
export function canonicalToolName(name: string): string {
  return TOOL_ALIASES[name] ?? name;
}
