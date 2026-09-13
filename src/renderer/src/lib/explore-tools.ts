/**
 * Explore-class tools — read-only context gathering whose OUTPUT is for the
 * agent, not the human. Inside an activity run these render bodyless (one
 * line per call, no disclosure): the model already consumed the content, and
 * a human who wants the file opens the peek from the row instead. Anything
 * else — a write, a command, a screenshot — keeps its own card with the diff
 * or the output behind it, because that is what the reader has to see.
 */

export const EXPLORE_TOOLS: ReadonlySet<string> = new Set([
  // Current registry.
  'read_file',
  'list_files',
  'search_files',
  'search_code',
  'run_skill',
  'web_search',
  'web_fetch_markdown',
  // Retired names, kept so archived transcripts still render the way they
  // did when they were recorded. Removing them would not lose a capability,
  // only re-render every old chat as a stack of standalone cards.
  'get_workspace_tree',
  'get_outline',
  'find_symbol',
  'go_to_definition',
  'find_references',
  'get_hover',
  'semantic_search',
  'find_similar_code',
  'count_matches',
  'read_package_json',
  'get_file_metadata',
]);

export function isExploreTool(name: string): boolean {
  return EXPLORE_TOOLS.has(name);
}

/**
 * What a run's header counts. "Ran 15 commands (1 failed), read 3 files,
 * created 2 files" — the verbs are the classes, in this order, and every tool
 * the model can call lands in exactly one of them. Retired names are placed
 * too, for the same replay reason as above.
 */
export type RunClass =
  | 'plan'
  | 'command'
  | 'read'
  | 'search'
  | 'list'
  | 'create'
  | 'edit'
  | 'shot'
  | 'agent'
  | 'other';

export const RUN_CLASS_ORDER: readonly RunClass[] = [
  'plan', 'command', 'read', 'search', 'list', 'create', 'edit', 'shot', 'agent', 'other',
];

export function runClass(name: string): RunClass {
  switch (name) {
    case 'execute_command':
    case 'open_terminal':
      return 'command';
    case 'read_file':
    case 'read_package_json':
    case 'get_file_metadata':
    case 'web_fetch_markdown':
    case 'fetch_url':
    case 'show_file_to_user':
      return 'read';
    case 'search_files':
    case 'search_code':
    case 'semantic_search':
    case 'find_similar_code':
    case 'count_matches':
    case 'web_search':
      return 'search';
    case 'list_files':
    case 'get_workspace_tree':
      return 'list';
    case 'write_to_file':
      return 'create';
    case 'replace_in_file':
    case 'multi_edit_file':
    case 'apply_unified_diff':
    case 'delete_lines':
      return 'edit';
    case 'take_screenshot':
    case 'browser':
    case 'browser_screenshot':
    case 'browser_navigate':
      return 'shot';
    case 'update_plan':
      return 'plan';
    case 'sessions':
      return 'search';
    case 'new_task':
      return 'agent';
    default:
      // A retired lookup (get_outline, find_references…) is a read in spirit.
      return isExploreTool(name) ? 'read' : 'other';
  }
}
