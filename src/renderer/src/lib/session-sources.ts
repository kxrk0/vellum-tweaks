import type { ToolCallView } from '@/stores/chat';

/** A file the agent referenced this session — a "source" in the pinned summary. */
export interface SessionSource {
  /** Workspace-relative (POSIX-normalised) path. */
  path: string;
  /** True when a write/edit tool touched it (vs. read-only). */
  edited: boolean;
}

const WRITE_TOOLS = new Set([
  'write_to_file',
  'replace_in_file',
  'multi_edit_file',
  'apply_unified_diff',
  'delete_lines',
  'compose_changes',
]);

const READ_TOOLS = new Set([
  'read_file',
  'show_file_to_user',
  'get_file_metadata',
  'format_file',
  'format_selection',
  'get_outline',
]);

function pathsFrom(tc: ToolCallView): string[] {
  const input = tc.finalInput;
  if (!input) return [];
  const out: string[] = [];
  if (typeof input['path'] === 'string') out.push(input['path']);
  // compose_changes carries an array of { path, ... }.
  const changes = input['changes'];
  if (Array.isArray(changes)) {
    for (const c of changes) {
      if (c && typeof c === 'object') {
        const p = (c as Record<string, unknown>)['path'];
        if (typeof p === 'string') out.push(p);
      }
    }
  }
  return out;
}

/**
 * Collect the distinct files the agent read or edited this session, in
 * first-seen order. `edited` is true when ANY write tool touched the path.
 */
export function collectSources(toolCalls: Record<string, ToolCallView>): SessionSource[] {
  const byPath = new Map<string, boolean>(); // path → edited
  for (const tc of Object.values(toolCalls)) {
    const isWrite = WRITE_TOOLS.has(tc.name);
    if (!isWrite && !READ_TOOLS.has(tc.name)) continue;
    for (const raw of pathsFrom(tc)) {
      const path = raw.replace(/\\/g, '/').trim();
      if (!path) continue;
      byPath.set(path, (byPath.get(path) ?? false) || isWrite);
    }
  }
  return [...byPath.entries()].map(([path, edited]) => ({ path, edited }));
}
