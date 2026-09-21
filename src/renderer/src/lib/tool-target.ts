import type { ToolCallView } from '@/stores/chat';

/**
 * The file an activity row points at, or null when it points at none.
 *
 * A tool row is a basic indicator now (user call 2026-09-21): no disclosure,
 * no body, nothing under the line. That leaves one job for a click, and it is
 * the one `explore-tools.ts` already wrote down for itself — "a human who
 * wants the file opens the peek from the row instead". `ExploreLineCard` held
 * exactly this rule and only explore-class calls ever reached it.
 *
 * Every tool in the registry that names a FILE uses `path`, so there is one
 * field to read and nothing to guess. The retired names are here for the
 * reason the renderer's other tool-name sets are: an archived transcript
 * still renders, and a row that used to click should still click.
 */
const FILE_PATH_TOOLS: ReadonlySet<string> = new Set([
  // Current registry.
  'read_file',
  'write_to_file',
  'replace_in_file',
  // Retired, kept so old chats behave the way they were recorded.
  'multi_edit_file',
  'create_file',
  'append_to_file',
  'insert_at_line',
  'read_file_lines',
  'get_outline',
]);

export function peekPathOf(tool: ToolCallView): string | null {
  // `list_files` and `search_files` take the directory they start FROM, and
  // peeking a folder opens nothing — a dead click costs more than the
  // affordance, which is why this is an allow-set rather than the whole of
  // "has a path".
  if (!FILE_PATH_TOOLS.has(tool.name)) return null;
  // The path rides on the INPUT, which streams: mid-write it is whatever
  // prefix has arrived, so a click then would open a file that does not exist.
  if (tool.status === 'pending' || tool.status === 'running') return null;
  const path = tool.finalInput?.['path'];
  return typeof path === 'string' && path ? path : null;
}
