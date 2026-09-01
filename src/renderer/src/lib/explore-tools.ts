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

/**
 * Shell commands that only LOOK at the workspace.
 *
 * The rule for what breaks an activity run was always "anything that changes
 * the world" — but it was applied per TOOL, and `execute_command` was treated
 * as world-changing on the strength of its name. So `ls`, `pwd` and `find`
 * each got their own row, with a Thought row wedged between, and a stretch of
 * plain looking-around rendered as seven stripes instead of one line. What
 * changes the world is the COMMAND, not the tool that carries it.
 *
 * Every segment of a compound command has to qualify, and any redirection
 * disqualifies the whole thing: `ls > out.txt` writes a file. When in doubt the
 * answer is false — a command shown as its own row is a small cost, a mutation
 * hidden inside a counted fold is not.
 */
const READ_ONLY_COMMANDS: ReadonlySet<string> = new Set([
  'ls', 'dir', 'pwd', 'cat', 'type', 'head', 'tail', 'find', 'grep', 'rg',
  'wc', 'tree', 'stat', 'file', 'du', 'df', 'echo', 'which', 'where',
  'whoami', 'date', 'basename', 'dirname', 'realpath', 'readlink', 'env',
  'printenv', 'uname', 'hostname', 'sort', 'uniq', 'cut', 'awk', 'sed',
]);

/** Read-only subcommands of tools whose first word alone says nothing. */
/** Global flags that consume the next word, so it is not the subcommand. */
const VALUE_FLAGS: ReadonlySet<string> = new Set([
  '-C', '-c', '--git-dir', '--work-tree', '--namespace', '--prefix', '--workspace',
]);

const READ_ONLY_SUBCOMMANDS: Record<string, ReadonlySet<string>> = {
  git: new Set(['status', 'log', 'diff', 'show', 'branch', 'remote', 'rev-parse', 'blame', 'ls-files', 'describe']),
  npm: new Set(['ls', 'list', 'view', 'outdated', 'why', 'config']),
  pnpm: new Set(['ls', 'list', 'why', 'outdated']),
  yarn: new Set(['list', 'why', 'info']),
  docker: new Set(['ps', 'images', 'logs']),
  kubectl: new Set(['get', 'describe', 'logs']),
};

export function isReadOnlyCommand(command: string | undefined): boolean {
  if (!command) return false;
  const cmd = command.trim();
  if (!cmd) return false;
  // A redirection makes any command a write, however innocent its verb.
  if (/[12]?>>?[^&]|(^|\s)tee(\s|$)/.test(cmd)) return false;
  // Substitutions can hide anything at all.
  if (/\$\(|`/.test(cmd)) return false;

  const segments = cmd.split(/\s*(?:&&|\|\||\||;)\s*/).filter((s) => s.trim());
  if (segments.length === 0) return false;

  return segments.every((seg) => {
    const words = seg.trim().split(/\s+/);
    const head = (words[0] ?? '').replace(/\.exe$/i, '').toLowerCase();
    if (READ_ONLY_COMMANDS.has(head)) return true;
    const subs = READ_ONLY_SUBCOMMANDS[head];
    if (!subs) return false;
    // Reach the subcommand past global flags — and past the VALUES those
    // flags take, or `git -C /repo diff` reads /repo as the subcommand.
    const rest = words.slice(1);
    let k = 0;
    while (k < rest.length && rest[k]!.startsWith('-')) {
      const flag = rest[k]!;
      k += VALUE_FLAGS.has(flag) && !flag.includes('=') ? 2 : 1;
    }
    const sub = rest[k];
    return Boolean(sub && subs.has(sub.toLowerCase()));
  });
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
