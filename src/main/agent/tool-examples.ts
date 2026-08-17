/**
 * Correct-usage examples for the tools a workspace keeps failing on.
 *
 * The metrics store already knows which tools fail here and says so. A model
 * usually failed because it got the SHAPE wrong — a SEARCH block that doesn't
 * match byte-for-byte, a diff without a header, a command wrapped in quotes it
 * added itself. One worked example fixes more of those than any amount of
 * prose, and it only costs tokens for the tools actually failing.
 */

/** Examples keyed by tool name. Kept short — a shape, not a tutorial. */
const EXAMPLES: Record<string, string> = {
  replace_in_file: [
    'replace_in_file — the SEARCH block must match the file BYTE FOR BYTE, including indentation:',
    '```',
    '<<<<<<< SEARCH',
    '  const timeout = 1000;',
    '=======',
    '  const timeout = 5000;',
    '>>>>>>> REPLACE',
    '```',
    'Read the file first and copy the lines out of it — do not retype them from memory.',
  ].join('\n'),

  execute_command: [
    'execute_command — pass the command exactly as a shell would receive it, unquoted as a whole:',
    '```json',
    '{ "command": "npm test -- --run" }',
    '```',
    'Not `"\'npm test\'"`, and no leading `$` or `>`.',
  ].join('\n'),

  write_to_file: [
    'write_to_file — `content` is the COMPLETE new file, never a fragment or a diff:',
    '```json',
    '{ "path": "src/a.ts", "content": "export const a = 1;\\n" }',
    '```',
    'Overwriting a file you have not read is refused. If the path may already exist, read it first — or use replace_in_file for a targeted change.',
  ].join('\n'),

  search_files: [
    'search_files — `pattern` is a REGEX, not a literal. Escape the characters that mean something:',
    '```json',
    '{ "pattern": "createServer\\\\(", "glob": "**/*.ts" }',
    '```',
    'Search a short distinctive fragment rather than a whole phrase; a long literal rarely matches byte-for-byte.',
  ].join('\n'),

  read_file: [
    'read_file — a path relative to the workspace root, with forward slashes:',
    '```json',
    '{ "path": "src/main/index.ts", "start_line": 1, "end_line": 200 }',
    '```',
    'Take the path from list_files or search_files output verbatim. Use the line range on a large file instead of reading it whole.',
  ].join('\n'),

  new_task: [
    'new_task — the child agent shares no context with you, so the prompt must stand alone:',
    '```json',
    '{ "subagent_type": "explore", "prompt": "Find where the HTTP server sets its listen port. Report file:line and the value." }',
    '```',
    'Ask for a conclusion, not a file dump — the point is that the reading happens in its context, not yours.',
  ].join('\n'),
};

/**
 * Examples for the tools named in this workspace's reliability hints.
 *
 * @param hints the lines from ToolMetricsStore.hints — each names its tool in
 *   backticks, which is the only coupling between the two.
 */
export function examplesForHints(hints: readonly string[], limit = 2): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const hint of hints) {
    const m = /`([a-z_0-9]+)`/.exec(hint);
    const tool = m?.[1];
    if (!tool || seen.has(tool)) continue;
    seen.add(tool);
    const example = EXAMPLES[tool];
    if (example) out.push(example);
    if (out.length >= limit) break;
  }
  return out;
}
