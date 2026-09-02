import { memo, useEffect, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { ChevronRight, AlertCircle } from 'lucide-react';
import { useChat, type ToolCallView } from '@/stores/chat';
import { cn } from '@/lib/cn';
import { peekFile } from '@/lib/file-peek';
import { isExploreTool, runClass, RUN_CLASS_ORDER, type RunClass } from '@/lib/explore-tools';
import { toolIdsOf, type ActivityMember } from '@/lib/activity-run';
import { describeToolEvent, ToolCallCard } from '../ToolCallCard';
import { parseDiffPreview, countDiff } from './diff-preview';
import { pluralKey, useT, type TranslationKey } from '@/i18n';

/**
 * ExploreGroup — one stretch of work rendered as ONE row, in the Claude Code
 * register:
 *
 *   Ran 15 commands (1 failed), created 2 files, edited a file  +389 −42  ›
 *
 * The header is a sentence made of counts: every class of call the run
 * contains, in a fixed order, with its failures named inside the verb they
 * belong to, and the diff stat of everything it wrote. While a call is in
 * flight the sentence shimmers and the counts tick up. Behind the chevron
 * every step sits in the order it happened — reads as bare lines (the model
 * already consumed the content; a human opens the peek from the row), writes
 * and commands as their own cards with the diff or the output behind them,
 * and the reasoning between them at the same row weight.
 */
interface Props {
  /** Tools and the thinking between them, in the order they happened.
   *  A run of context-gathering is one activity whether or not the model
   *  reasoned partway through it — splitting on that produced a stripe of
   *  alternating rows and prevented the fold from ever forming. */
  members: ActivityMember[];
}


const RUN_KEY: Record<RunClass, 'run.command' | 'run.read' | 'run.search' | 'run.list' | 'run.create' | 'run.edit' | 'run.shot' | 'run.agent' | 'run.other'> = {
  command: 'run.command',
  read: 'run.read',
  search: 'run.search',
  list: 'run.list',
  create: 'run.create',
  edit: 'run.edit',
  shot: 'run.shot',
  agent: 'run.agent',
  other: 'run.other',
};

/**
 * What the call in flight is doing, in the model's own words when it gave
 * them. The write tools take a `reason` — one sentence saying what the change
 * is for — and the run's header is where that sentence belongs: "Creating
 * the landing page" says more than "Creating index.html", and both say more
 * than a past-tense count over a row that is still running.
 */
function liveLabelOf(tool: ToolCallView): string {
  const reason = tool.finalInput?.['reason'];
  if (typeof reason === 'string' && reason.trim()) return reason.trim();
  return describeToolEvent(tool, true);
}

/** "Ran 2 commands (1 failed), read 3 files, created 1 file" */
function summarizeRun(
  tools: ToolCallView[],
  tt: (key: TranslationKey, vars?: Record<string, string | number>) => string
): string {
  if (tools.length === 0) return tt('run.thinking');
  const counts: Partial<Record<RunClass, number>> = {};
  const failed: Partial<Record<RunClass, number>> = {};
  for (const t of tools) {
    const c = runClass(t.name);
    counts[c] = (counts[c] ?? 0) + 1;
    if (t.isError || t.status === 'error') failed[c] = (failed[c] ?? 0) + 1;
  }
  const line = RUN_CLASS_ORDER.filter((c) => counts[c])
    .map((c) => {
      const n = counts[c]!;
      const f = failed[c] ?? 0;
      const part = tt(pluralKey(RUN_KEY[c], n), { count: n });
      return f > 0 ? `${part} (${tt(pluralKey('run.failed', f), { count: f })})` : part;
    })
    .join(', ');
  return line.charAt(0).toUpperCase() + line.slice(1);
}

/** Lines added and removed across every write in the run, or null when it
 *  wrote nothing — the same parse the write's own card uses. */
function diffStatOf(tools: ToolCallView[]): { added: number; removed: number } | null {
  let added = 0;
  let removed = 0;
  let wrote = false;
  for (const t of tools) {
    if (t.name !== 'write_to_file' && t.name !== 'replace_in_file') continue;
    wrote = true;
    const d = countDiff(parseDiffPreview(t.name, t.finalInput, t.partialJson).lines);
    added += d.added;
    removed += d.removed;
  }
  return wrote ? { added, removed } : null;
}

/** Compact arg chips from the call input — the label already carries the
 *  primary target (path/pattern), so only show the secondary primitives. */
function argChips(tool: ToolCallView): string[] {
  const input = tool.finalInput;
  if (!input) return [];
  // `command` joins the list because the label already reads "Ran ls -la …";
  // a chip repeating it put the same string on the row twice.
  const skip = new Set(['path', 'pattern', 'query', 'symbol', 'name', 'filePath', 'command']);
  return Object.entries(input)
    .filter(([key]) => !skip.has(key))
    .flatMap(([key, value]) => {
      if (typeof value === 'string' && value.length <= 40) return [`${key}=${value}`];
      // Numbers name a real distinction — start_line=420 says which window was
      // read. Booleans do not: the only one in the whole registry is
      // `list_files.recursive`, whose own schema says "Default true", so the
      // chip spent a word restating the default next to a label that had
      // already said what happened.
      if (typeof value === 'number') return [`${key}=${value}`];
      return [];
    })
    .slice(0, 2);
}

/** Result-derived suffix: "12 matches", "34 files" — from the structured
 *  display payload when the tool attached one. */
function resultMeta(
  tool: ToolCallView,
  tt: (key: TranslationKey, vars?: Record<string, string | number>) => string
): string | null {
  const d = tool.display;
  if (!d) return null;
  if (d.kind === 'search-results') return tt(pluralKey('explore.matches', d.total), { count: d.total });
  if (d.kind === 'file-tree') {
    return tt(d.truncated ? 'explore.entriesMore' : 'explore.entries', { count: d.entries.length });
  }
  return null;
}

/**
 * Tools whose `path` argument names a FILE. The rest take a directory
 * (list_files ".", search_files "src/") and used to render as clickable rows
 * that could only fail — clicking "Listed ." asked the previewer to open a
 * directory and stacked a "Couldn't open ." toast for every attempt.
 */
const FILE_PATH_TOOLS = new Set([
  'read_file',
  'write_to_file',
  'replace_in_file',
  'multi_edit_file',
  'apply_unified_diff',
  'delete_lines',
  'get_file_metadata',
  'format_file',
  'show_file_to_user',
]);

function rowPath(tool: ToolCallView): string | null {
  if (!FILE_PATH_TOOLS.has(tool.name)) return null;
  const p = tool.finalInput?.['path'];
  if (typeof p !== 'string' || p.length === 0) return null;
  // A file tool can still be handed a directory by a confused model; a path
  // with no extension in its last segment is not worth opening.
  const base = p.split(/[\\/]/).filter(Boolean).pop() ?? '';
  return base.includes('.') && base !== '.' && base !== '..' ? p : null;
}

/** Test hook — the linking rule is the part worth locking. */
export const rowPathForTest = rowPath;

/**
 * The failure, for the row's tooltip.
 *
 * It used to render as a red line under the row. Inside a fold whose whole
 * point is that a stretch of looking around reads as ONE thing, a two-line
 * paragraph of ENOENT per failed call is the loudest element on screen — and
 * the reader almost never needs it, because the model already read it and
 * recovered. The row now carries a single fail icon and keeps the text on
 * hover, so nothing is lost and nothing shouts.
 */
function errorExcerpt(tool: ToolCallView): string | null {
  if (!(tool.isError || tool.status === 'error') || !tool.result) return null;
  return tool.result.split('\n')[0]!.slice(0, 140);
}

function ExploreGroupInner({ members }: Props) {
  const tt = useT();
  const toolCalls = useChat((s) => s.toolCalls);
  const [expanded, setExpanded] = useState(false);

  const tools = toolIdsOf(members)
    .map((id) => toolCalls[id])
    .filter((t): t is ToolCallView => Boolean(t));

  // Title hysteresis — asymmetric so the header can never contradict the rows.
  // Entering the running state commits immediately (leading edge): if any row
  // is shimmering, the header must say "Exploring" that same frame. Leaving it
  // is deferred 250ms (trailing edge) to swallow the sub-250ms gaps that made
  // the header flash Explored→Exploring — a cached read finishing between
  // paints, or the lull between agent iterations. A symmetric debounce could
  // stall forever under a fast burst, freezing the header on "Explored" while
  // rows visibly ran; the leading edge closes that hole.
  const derivedRunning = tools.some((t) => t.status === 'pending' || t.status === 'running');
  const [running, setRunning] = useState(derivedRunning);
  useEffect(() => {
    if (derivedRunning === running) return;
    if (derivedRunning) {
      setRunning(true);
      return;
    }
    const t = setTimeout(() => setRunning(false), 250);
    return () => clearTimeout(t);
  }, [derivedRunning, running]);

  // Render when there is something to SHOW. Asking only about tools dropped a
  // run of pure reasoning on the floor; asking only about members drew an
  // empty header for a call whose event has not landed yet. Both, then.
  const hasThinking = members.some((m) => m.kind === 'thinking');
  if (tools.length === 0 && !hasThinking) return null;

  // A call in flight owns the header: what it is doing, not what was done.
  // The header used to say "Created 1 file" over a row still saying
  // "Creating index.html" — a count in the past tense over live work.
  const liveTool = tools.find((t) => t.status === 'pending' || t.status === 'running');
  const summary = liveTool ? liveLabelOf(liveTool) : summarizeRun(tools, tt);
  const stat = diffStatOf(tools);

  return (
    <div className="vlm-explore-group">
      <button
        type="button"
        className="vlm-tool-event-header vlm-run-header"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        aria-label={tt('explore.ariaSteps', { title: summary, count: tools.length })}
      >
        <span className={cn('vlm-tool-event-label', running && 'vlm-thinking-shimmer')}>
          {summary}
        </span>
        {stat && (stat.added > 0 || stat.removed > 0) && (
          <span
            className="vlm-run-diffstat"
            aria-label={tt('card.diffstatAria', { added: stat.added, removed: stat.removed })}
          >
            {stat.added > 0 && <span className="vlm-run-diffstat-add">+{stat.added}</span>}
            {stat.removed > 0 && <span className="vlm-run-diffstat-del">−{stat.removed}</span>}
          </span>
        )}
        <ChevronRight className={cn('vlm-tool-event-chev', expanded && 'is-open')} />
      </button>

      <div className={cn('vlm-cot-collapse', expanded && 'is-open')} aria-hidden={!expanded}>
        <div className="overflow-hidden">
          <div className="vlm-explore-rows">
            {members.map((member, memberIndex) => {
              if (member.kind === 'thinking') {
                // Reasoning inside a run is a step like any other. It keeps the
                // place it happened in — that is what putting it in the member
                // list rather than merging the text achieves — but it does not
                // get a heavier row than the calls around it.
                return (
                  <ThinkingRow
                    key={`t${memberIndex}`}
                    text={member.text}
                    startedAt={member.startedAt}
                    endedAt={member.endedAt}
                  />
                );
              }
              const tool = toolCalls[member.id];
              if (!tool) return null;
              // The diff or the output is what the reader came for — the
              // card carries it, at row weight, in its place in the order.
              if (!isExploreTool(tool.name)) {
                return (
                  <div key={tool.id} className="vlm-explore-row-wrap vlm-explore-row-wrap--card">
                    <ToolCallCard toolId={tool.id} />
                  </div>
                );
              }
              const isRunning = tool.status === 'pending' || tool.status === 'running';
              const path = rowPath(tool);
              const chips = argChips(tool);
              const meta = resultMeta(tool, tt);
              const error = errorExcerpt(tool);
              const clickable = !!path && !isRunning;
              return (
                <div key={tool.id} className="vlm-explore-row-wrap">
                  <div
                    className={cn('vlm-explore-row', clickable && 'vlm-explore-row--link')}
                    {...(error ? { title: error } : {})}
                    {...(clickable
                      ? {
                          role: 'button',
                          tabIndex: 0,
                          ...(error ? {} : { title: tt('explore.preview', { path }) }),
                          onClick: () => peekFile(path),
                          onKeyDown: (e: ReactKeyboardEvent) => {
                            if (e.key === 'Enter') peekFile(path);
                          },
                        }
                      : {})}
                  >
                    <span
                      className={cn('vlm-explore-row-label', isRunning && 'vlm-thinking-shimmer')}
                    >
                      {describeToolEvent(tool, isRunning)}
                    </span>
                    {error && (
                      <AlertCircle
                        className="vlm-explore-row-fail"
                        strokeWidth={2}
                        aria-label={tt('explore.rowFailed')}
                      />
                    )}
                    {chips.map((chip, i) => (
                      <span key={i} className="vlm-explore-row-arg">{chip}</span>
                    ))}
                    {meta && <span className="vlm-explore-row-meta">{meta}</span>}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * A reasoning step inside an activity run — "Thought 3s", expanding in place
 * to the reasoning itself.
 *
 * Deliberately the same row weight as a tool line. A full ThinkingBlock here
 * would make the model's aside louder than the work it was reasoning about,
 * which is the stripe this whole change exists to remove.
 */
function ThinkingRow({
  text,
  startedAt,
  endedAt,
}: {
  text: string;
  startedAt: number;
  endedAt?: number;
}) {
  const tt = useT();
  const [open, setOpen] = useState(false);
  const secs =
    typeof endedAt === 'number' && typeof startedAt === 'number' && endedAt > startedAt
      ? Math.max(1, Math.round((endedAt - startedAt) / 1000))
      : null;
  const label = secs ? tt('msg.thinkingFor', { duration: `${secs}s` }) : tt('msg.thinking');
  const hasBody = text.trim().length > 0;

  return (
    <div className="vlm-explore-row-wrap">
      <div
        className={cn(
          'vlm-explore-row',
          'vlm-explore-row--thought',
          hasBody && 'vlm-explore-row--link'
        )}
        {...(hasBody
          ? {
              role: 'button',
              tabIndex: 0,
              'aria-expanded': open,
              onClick: () => setOpen((v) => !v),
              onKeyDown: (e: ReactKeyboardEvent) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setOpen((v) => !v);
                }
              },
            }
          : {})}
      >
        {/* `!endedAt` read a settled-with-no-duration row (endedAt: 0, which is
            how a replayed transcript arrives) as still running. Only an ABSENT
            end means live. */}
        <span
          className={cn(
            'vlm-explore-row-label',
            endedAt === undefined && 'vlm-thinking-shimmer'
          )}
        >
          {label}
        </span>
      </div>
      {open && hasBody && <div className="vlm-explore-row-thought">{text}</div>}
    </div>
  );
}

export const ExploreGroup = memo(ExploreGroupInner);
