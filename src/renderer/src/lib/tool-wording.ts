/**
 * What a tool call SAYS, and the mark it wears.
 *
 * These were the only reachable exports of `ToolCallCard.tsx` once a tool
 * row stopped opening (user call 2026-09-21: rows are basic indicators, no
 * disclosure, no body). The card itself rendered the diff preview, the
 * result body, the output tail and the collapse — all of it behind a
 * disclosure that no longer exists — while its two live call sites both
 * returned another component on their first line. The wording and the icon
 * are what four surfaces actually import, so they live on their own here.
 *
 * The retired names stay for the reason they always did: an archived
 * transcript replays through this map, and a name the registry dropped
 * still has to land on the class it belonged to.
 */
import {
  FileText,
  FilePlus2,
  Pencil,
  Search,
  FolderTree,
  Terminal,
  TerminalSquare,
  HelpCircle,
  Flag,
  Layers,
  ListTodo,
  MessagesSquare,
  Globe,
  Camera,
  Brush,
  Contrast,
  Wand2,
  Plug,
  Sparkles,
  Zap,
} from 'lucide-react';
import type { ToolCallView } from '@/stores/chat';
import { t } from '@/i18n';

/**
 * The mark for a tool this build has never heard of — one a skill contributed,
 * a plugin declared, or an MCP server exposed. It used to fall through to the
 * file-read glyph, which says something false about what just happened.
 */
export function iconForTool(name: string): typeof FileText {
  const known = TOOL_ICONS[name];
  if (known) return known;
  // Both shapes: `mcp__server__tool` is what is sent now, `mcp.server.tool` is
  // what archived transcripts carry (the dots were rejected by every provider).
  return name.startsWith('mcp__') || name.startsWith('mcp.') ? Plug : Wand2;
}

export const TOOL_ICONS: Record<string, typeof FileText> = {
  read_file: FileText,
  new_task: Layers,
  write_to_file: FilePlus2,
  replace_in_file: Pencil,
  search_files: Search,
  list_files: FolderTree,
  execute_command: Terminal,
  open_terminal: TerminalSquare,
  ask_followup_question: HelpCircle,
  attempt_completion: Flag,
  update_plan: ListTodo,
  sessions: MessagesSquare,

  // Web research. `web_search` was falling through to the read_file mark, so a
  // row that says "Searched the web" wore the same glyph as the file read
  // beside it (user screenshot 2026-09-10). Fetching a page is the same errand
  // as searching for one, so the two share the mark and the sentence
  // distinguishes them.
  web_search: Globe,
  web_fetch_markdown: Globe,
  browser: Globe,
  browser_navigate: Globe,
  fetch_url: Globe,

  // The design loop's eyes, and the skill runner.
  take_screenshot: Camera,
  browser_screenshot: Camera,
  run_skill: Zap,

  // Tools a SKILL brings with it. They are not in the registry — they exist
  // only in a session that loaded the skill — so they arrived here as the
  // generic file mark, three design steps all wearing the glyph of a file read
  // (user screenshot 2026-09-14). A brush and a contrast disc say what they
  // are at a glance.
  design_audit: Brush,
  design_contrast: Contrast,

  // Semantic search is not a filename scan — it is the whole point of having
  // it next to search_files, so it cannot wear the same mark.
  search_code: Sparkles,
  semantic_search: Sparkles,
  find_similar_code: Sparkles,
  count_matches: Search,

  // Retired names. Archived transcripts replay through this map, so a name the
  // registry dropped still has to land on the class it belonged to instead of
  // defaulting every old card to the read mark.
  multi_edit_file: Pencil,
  apply_unified_diff: Pencil,
  delete_lines: Pencil,
  get_workspace_tree: FolderTree,
};

/**
 * What part of the file a read asked for. A symbol read and a ranged read are
 * the model choosing a piece rather than the whole, and a row that says only
 * the file name hides that choice. `path › Store.load` is the crumb shape the
 * top bar uses; `path:20–34` is how a line range is written everywhere else.
 */
function readTarget(shortPath: string, input: Record<string, unknown>): string {
  if (typeof input.symbol === 'string' && input.symbol.trim()) return `${shortPath} › ${input.symbol.trim()}`;
  const start = Number(input.start_line) > 0 ? Number(input.start_line) : null;
  const end = Number(input.end_line) > 0 ? Number(input.end_line) : null;
  if (start && end) return `${shortPath}:${start}–${end}`;
  if (start) return `${shortPath}:${start}–`;
  if (end) return `${shortPath}:1–${end}`;
  return shortPath;
}

export function describeToolEvent(tool: ToolCallView, live: boolean, pathOverride?: string): string {
  const input = tool.finalInput ?? {};
  // The model's own sentence about the call wins over the generated one —
  // "Installing the test runner" says what "Ran npm install" cannot. Same
  // words live and settled: it describes the intent, not the tense.
  const reason = input.reason;
  if (typeof reason === 'string' && reason.trim()) return reason.trim();
  // For file mutations the caller passes the path parsed from the (possibly
  // still-streaming) input, so "Creating <path>" shows the real path the
  // moment it arrives — not "Creating file" until the call finishes.
  const path = pathOverride || (typeof input.path === 'string' ? input.path : '');
  const cmd = typeof input.command === 'string' ? input.command : '';
  const pattern = typeof input.pattern === 'string' ? input.pattern : '';
  const query = typeof input.query === 'string' ? input.query : '';
  const url = typeof input.url === 'string' ? input.url : '';
  const symbol =
    typeof input.symbol === 'string'
      ? input.symbol
      : typeof input.name === 'string'
        ? input.name
        : '';
  // `live` true → present tense ("Creating x", "Editing x", "Running …") so
  // the spinner reads as an in-progress action; false → past tense. Labels
  // resolve through the i18n dictionary (non-reactive t() — every consumer
  // component subscribes via useT(), so a locale switch re-renders them).
  const tense = live ? 'live' : 'done';
  const verb = (base: string, vars?: Record<string, string | number>): string =>
    t(`${base}.${tense}` as Parameters<typeof t>[0], vars);
  switch (tool.name) {
    case 'read_file':
      return verb('tool.read', { target: path ? readTarget(shortenPath(path), input) : t('tool.target.file') });
    case 'write_to_file':
      return verb('tool.create', { target: path ? shortenPath(path) : t('tool.target.file') });
    case 'replace_in_file':
    case 'multi_edit_file':
      return verb('tool.edit', { target: path ? shortenPath(path) : t('tool.target.file') });
    case 'sessions': {
      const act = typeof input['action'] === 'string' ? input['action'] : 'list';
      return verb('tool.sessions', { action: act });
    }
    // A skill's own tools. Named for what they DO — the raw tool id is still
    // one hover away in Inspect, and in the head sentence.
    case 'design_audit':
      return verb('tool.designAudit');
    case 'design_contrast':
      return verb('tool.designContrast');
    case 'design_direction': {
      const seed = typeof input['seed'] === 'string' ? input['seed'] : '';
      return verb('tool.designDirection', { target: seed || t('tool.target.file') });
    }
    case 'design_search': {
      // Four of these in a row are four different questions. Without the
      // domain and the query they render as four identical rows that say
      // only that a tool ran (user screenshot 2026-09-17).
      const domain = typeof input['domain'] === 'string' ? input['domain'] : '';
      return verb('tool.designSearch', {
        domain: domain || 'design',
        q: truncate(query || (typeof input['query'] === 'string' ? input['query'] : ''), 36),
      });
    }
    case 'design_system': {
      const palette = typeof input['palette'] === 'string' ? input['palette'] : '';
      const type = typeof input['type'] === 'string' ? input['type'] : '';
      return verb('tool.designSystem', { palette: palette || '?', type: type || '?' });
    }
    case 'run_skill': {
      // Which procedure the agent decided to follow is the whole content of
      // this step — "Loading skill" says only that one exists.
      const id = typeof input['skill'] === 'string' ? input['skill'] : '';
      return id ? verb('tool.skill', { target: id }) : verb('tool.skillAny');
    }
    case 'update_plan': {
      const steps = Array.isArray(input['steps']) ? (input['steps'] as Array<{ status?: unknown } | string>) : [];
      const done = steps.filter((st) => typeof st === 'object' && st !== null && st.status === 'completed').length;
      return verb('tool.plan', { done, total: steps.length });
    }
    case 'search_files':
      return pattern
        ? verb('tool.searchFor', { q: truncate(pattern, 36) })
        : verb('tool.searchFiles');
    case 'list_files':
      return verb('tool.list', { target: path ? shortenPath(path) : t('tool.target.files') });
    case 'execute_command':
    case 'open_terminal':
      return verb('tool.run', { target: cmd ? truncate(cmd, 60) : t('tool.target.command') });
    case 'apply_unified_diff':
    case 'delete_lines':
      return verb('tool.patch', { target: path ? shortenPath(path) : t('tool.target.file') });
    case 'git_status':
      return verb('tool.gitStatus');
    case 'git_diff':
      return verb('tool.gitDiff');
    case 'git_log':
      return verb('tool.gitLog');
    case 'git_commit':
      return verb('tool.gitCommit');
    case 'git_blame':
      return path ? verb('tool.blame', { target: shortenPath(path) }) : verb('tool.blameNo');
    case 'web_search':
      return query
        ? verb('tool.webSearchFor', { q: truncate(query, 36) })
        : verb('tool.webSearch');
    case 'fetch_url':
    case 'web_fetch_markdown':
    case 'check_url_status':
      return verb('tool.fetch', {
        target: url ? truncate(prettyHost(url), 40) : t('tool.target.page'),
      });
    case 'find_symbol':
      return symbol ? verb('tool.findSymbol', { q: truncate(symbol, 36) }) : verb('tool.findSymbolNo');
    case 'go_to_definition':
      return verb('tool.goToDef');
    case 'find_references':
      return verb('tool.findRefs');
    case 'get_outline':
      return path ? verb('tool.outline', { target: shortenPath(path) }) : verb('tool.outlineNo');
    case 'search_code':
    case 'semantic_search':
    case 'find_similar_code':
      return query
        ? verb('tool.codeSearchFor', { q: truncate(query, 36) })
        : verb('tool.codeSearch');
    case 'take_screenshot':
      return url
        ? verb('tool.shot', { target: truncate(prettyHost(url), 40) })
        : verb('tool.shotAny');
    case 'browser': {
      // One tool, thirteen actions — and the action is the whole step. A row
      // that said only "browser" described a navigation, a click and a read
      // identically.
      const action = typeof input['action'] === 'string' ? input['action'] : 'state';
      const selector = typeof input['selector'] === 'string' ? input['selector'] : '';
      switch (action) {
        case 'navigate':
          return url
            ? verb('tool.browseTo', { target: truncate(prettyHost(url), 40) })
            : verb('tool.browserAct', { action });
        case 'click':
          return verb('tool.browserClick', {
            target: truncate(selector, 36) || t('tool.target.page'),
          });
        case 'type':
          return verb('tool.browserType', {
            target: truncate(selector, 36) || t('tool.target.page'),
          });
        case 'read':
          return verb('tool.browserRead');
        case 'screenshot':
          return verb('tool.shotAny');
        default:
          return verb('tool.browserAct', { action });
      }
    }
    case 'ask_followup_question':
      return verb('tool.askUser');
    case 'attempt_completion':
      return verb('tool.answer');
    case 'run_tsc':
      return verb('tool.tsc');
    case 'run_eslint':
      return verb('tool.lint');
    case 'get_diagnostics':
      return verb('tool.diag');
    case 'new_task':
      return verb('tool.subagent');
    case 'save_to_memory':
      return verb('tool.memorySave');
    default: {
      // Generic tool — show its name in mono so MCP / debug tools still
      // read clearly without inventing a verb we don't have data for.
      const arg = path || cmd || pattern;
      return arg ? `${tool.name} ${truncate(arg, 40)}` : tool.name;
    }
  }
}

function shortenPath(p: string): string {
  // Strip leading ./ for a tighter look. Keep absolute paths as-is so
  // the user can spot escapes outside the workspace at a glance.
  return p.replace(/^\.\//, '');
}

function truncate(s: string, max: number): string {
  return s.length > max ? s.slice(0, max - 1) + '…' : s;
}

/** Host + path tail of a URL for a compact "Fetched example.com/docs" label.
 *  Falls back to the raw string when it isn't a parseable URL. */
function prettyHost(u: string): string {
  try {
    const { host, pathname } = new URL(u);
    const tail = pathname && pathname !== '/' ? pathname : '';
    return host.replace(/^www\./, '') + tail;
  } catch {
    return u.replace(/^https?:\/\//, '');
  }
}
