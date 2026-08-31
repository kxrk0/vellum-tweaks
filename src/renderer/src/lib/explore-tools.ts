/**
 * Explore-class tools — read-only context gathering whose OUTPUT is for the
 * agent, not the human. The timeline renders these bodyless (opencode's
 * "Gathered context" register): consecutive runs collapse into one counted
 * group row, single calls render as a plain one-liner, and neither carries a
 * disclosure body — the model already consumed the content, and a human who
 * wants the file opens the FilePeek overlay from the row instead.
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
  // Retired names, kept so archived transcripts still fold the same way they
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

/** Bucket an explore tool into the group-summary counters. */
export function exploreBucket(name: string): 'read' | 'search' | 'list' | 'lookup' {
  switch (name) {
    case 'read_file':
    case 'read_package_json':
    case 'get_file_metadata':
    case 'web_fetch_markdown':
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
    default:
      return 'lookup';
  }
}

/** Segment a tools-block id list into explore runs vs standalone cards.
 *  An explore run of 2+ becomes a counted group; a single explore call stays
 *  standalone (the one-liner card is already minimal). */
export type ToolSegment =
  | { kind: 'group'; ids: string[] }
  | { kind: 'single'; id: string };

export function segmentToolIds(
  ids: readonly string[],
  toolNameOf: (id: string) => string | undefined
): ToolSegment[] {
  const out: ToolSegment[] = [];
  let run: string[] = [];
  const flush = (): void => {
    if (run.length >= 2) out.push({ kind: 'group', ids: run });
    else for (const id of run) out.push({ kind: 'single', id });
    run = [];
  };
  for (const id of ids) {
    const name = toolNameOf(id);
    if (name && isExploreTool(name)) {
      run.push(id);
    } else {
      flush();
      out.push({ kind: 'single', id });
    }
  }
  flush();
  return out;
}
