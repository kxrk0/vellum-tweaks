import { memo, useEffect, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { ChevronRight, Loader2, Telescope, AlertCircle } from 'lucide-react';
import { useChat, type ToolCallView } from '@/stores/chat';
import { cn } from '@/lib/cn';
import { peekFile } from '@/lib/file-peek';
import { exploreBucket } from '@/lib/explore-tools';
import { toolIdsOf, type ActivityMember } from '@/lib/activity-run';
import { describeToolEvent } from '../ToolCallCard';
import { pluralKey, useT, type TranslationKey } from '@/i18n';

/**
 * ExploreGroup — one stretch of context-gathering rendered as ONE counted row
 * (opencode's "Gathered context" register):
 *
 *   ▸ Explored   4 read · 2 search · 1 list
 *
 * While any call is in flight the title shimmers as "Exploring…" and the
 * counts tick up live. Expanding reveals one BODYLESS line per call — verb +
 * target + arg chips; a row with a file path opens the FilePeek overlay.
 * A failed call carries one fail icon and keeps its reason in the row's
 * tooltip — the excerpt used to print under the row in red, which made the
 * loudest thing in the fold a message the model had already recovered from.
 */

interface Props {
  /** Tools and the thinking between them, in the order they happened.
   *  A run of context-gathering is one activity whether or not the model
   *  reasoned partway through it — splitting on that produced a stripe of
   *  alternating rows and prevented the fold from ever forming. */
  members: ActivityMember[];
  /** What the turn is doing between steps. Present only on the LAST group of a
   *  streaming turn — the one whose header is the live slot right now. */
  phaseLabel?: string | null;
}

const BUCKET_ORDER = ['read', 'search', 'list', 'lookup'] as const;

function summaryCounts(
  tools: ToolCallView[],
  tt: (key: TranslationKey, vars?: Record<string, string | number>) => string
): string {
  const counts: Record<string, number> = {};
  for (const t of tools) {
    const bucket = exploreBucket(t.name);
    counts[bucket] = (counts[bucket] ?? 0) + 1;
  }
  return BUCKET_ORDER.filter((b) => counts[b])
    .map((b) => `${counts[b]} ${tt(`explore.bucket.${b}` as TranslationKey)}`)
    .join(' · ');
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

function ExploreGroupInner({ members, phaseLabel }: Props) {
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

  const errorCount = tools.filter((t) => t.isError || t.status === 'error').length;
  const title = tt(running ? 'explore.exploring' : 'explore.explored');
  // Whichever call is in flight names itself, through the same describer its
  // row uses — so the tail and the row it becomes cannot say different things.
  // ONE slot. While the run is live the header says what is happening right
  // now — the call in flight, or the gap between calls — and settles to the
  // counted summary when it ends. The status used to sit on its own line under
  // the header, which meant two things moved and the live line walked further
  // down the page with every step; here it never moves at all.
  // Only the designated slot animates a label. While a turn streams the
  // ActivityTicker owns that slot; a group rendered inside its expanded body
  // keeps its counted header, or a second moving line would appear the moment
  // the reader opened the steps.
  const isSlot = phaseLabel !== undefined;
  const liveTool = tools.find((t) => t.status === 'pending' || t.status === 'running');
  const liveLabel = isSlot
    ? (liveTool ? describeToolEvent(liveTool, true) : (phaseLabel ?? null))
    : null;

  return (
    <div className="vlm-explore-group">
      <button
        type="button"
        className="vlm-tool-event-header"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        aria-label={tt('explore.ariaSteps', { title, count: tools.length })}
      >
        {running ? (
          <Loader2 className="vlm-tool-event-icon animate-spin" strokeWidth={1.7} />
        ) : (
          <Telescope className="vlm-tool-event-icon" strokeWidth={1.7} />
        )}
        {liveLabel ? (
          // Keyed on its own text so React remounts the span and the rise-and-
          // fade runs on every change: the slot holds still, the words move
          // through it.
          <span key={liveLabel} className="vlm-tool-event-label vlm-status-word">
            {liveLabel}…
          </span>
        ) : (
          <>
            <span className={cn('vlm-tool-event-label', running && 'vlm-thinking-shimmer')}>
              {title}
            </span>
            <span className="vlm-explore-counts">{summaryCounts(tools, tt)}</span>
          </>
        )}
        {errorCount > 0 && (
          <span
            className="vlm-explore-error"
            title={tt(pluralKey('explore.failed', errorCount), { count: errorCount })}
          >
            <AlertCircle className="h-3 w-3" strokeWidth={2} />
            {errorCount}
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
