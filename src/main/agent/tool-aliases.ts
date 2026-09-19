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
  TodoWrite: 'update_plan',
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
  Task: 'new_task',
  Skill: 'run_skill',
  // OpenAI / generic shell-style aliases
  shell: 'execute_command',
  file_read: 'read_file',
  file_write: 'write_to_file',
  file_edit: 'replace_in_file',
  // Observed 2026-09-13: a model that had been calling `write_to_file` all
  // session reached for `write_file` once and lost the turn to "Unknown tool".
  write_file: 'write_to_file',
  edit_file: 'replace_in_file'
};

/**
 * Canonical ARGUMENT names, for the same reason as the tool names above.
 *
 * Aliasing `Read` to `read_file` and then refusing the `file_path` it comes
 * with is half a decision. Claude Code's tools take `file_path`, `todos`,
 * `old_string` and `new_string`; ours take `path`, `steps`, `search` and
 * `replace`. The near-miss rule in `validate-input` catches a name that
 * differs by a prefix (`contents` for `content`) and none of these differ that
 * way — measured, it catches two of eight — so every one of them cost a full
 * round trip to re-send an argument the model had already written.
 *
 * Applied ONLY where the canonical field is required and absent and the alias
 * is in no schema, so nothing real is ever overwritten.
 */
export const ARG_ALIASES: Record<string, string> = {
  // Anthropic Claude Code
  file_path: 'path',
  filePath: 'path',
  todos: 'steps',
  old_string: 'search',
  new_string: 'replace',
  // Cline / Roo and generic shell conventions
  filepath: 'path',
  old_str: 'search',
  new_str: 'replace',
  cmd: 'command'
};

/** Resolve any model-emitted or user-written tool name to its canonical form. */
export function canonicalToolName(name: string): string {
  return TOOL_ALIASES[name] ?? name;
}

/**
 * The registry name a made-up one most likely meant.
 *
 * An alias table only covers names somebody has already seen. A model that
 * invents `write_file` when the tool is `write_to_file` gets "Unknown tool"
 * and no way forward, which costs a whole turn; the words it chose are almost
 * always the right ones in the wrong arrangement, so compare the word SETS.
 * Returns null unless the overlap is decisive, because a wrong suggestion is
 * worse than none.
 */
export function suggestToolName(name: string, known: readonly string[]): string | null {
  // `file` and `files` are the same word for this purpose — `file_search` and
  // `search_files` differ only in plural and word order.
  const words = (s: string): Set<string> =>
    new Set(
      s
        .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter(Boolean)
        .map((w) => (w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w))
    );
  const want = words(name);
  if (want.size === 0) return null;

  let best: { name: string; score: number } | null = null;
  for (const candidate of known) {
    const have = words(candidate);
    let shared = 0;
    for (const w of want) if (have.has(w)) shared++;
    // Jaccard: every word of one name present in the other scores 1.
    const score = shared / (want.size + have.size - shared);
    if (!best || score > best.score) best = { name: candidate, score };
  }
  return best && best.score >= 0.5 ? best.name : null;
}
