/**
 * Correct-usage examples for the tools a workspace keeps failing on.
 *
 * The metrics store already knows which tools fail here and says so ("prefer
 * multi_edit_file"). Naming a better tool helps a strong model; a compact one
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

  multi_edit_file: [
    'multi_edit_file — `edits` is an array of {old, new} pairs, each `old` unique in the file:',
    '```json',
    '{ "path": "src/a.ts", "edits": [{ "old": "const a = 1;", "new": "const a = 2;" }] }',
    '```',
  ].join('\n'),

  apply_unified_diff: [
    'apply_unified_diff — the patch needs real hunk headers with correct line numbers:',
    '```',
    '@@ -12,3 +12,3 @@',
    '-  const timeout = 1000;',
    '+  const timeout = 5000;',
    '```',
    'If the line numbers are uncertain, use replace_in_file or multi_edit_file instead.',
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
  ].join('\n'),

  delete_lines: [
    'delete_lines — 1-based, inclusive, and the range must exist in the file as it is NOW:',
    '```json',
    '{ "path": "src/a.ts", "startLine": 10, "endLine": 12 }',
    '```',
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
