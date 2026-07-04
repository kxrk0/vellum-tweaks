import { memo, useEffect, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { ChevronRight, Loader2, Telescope, AlertCircle } from 'lucide-react';
import { useChat, type ToolCallView } from '@/stores/chat';
import { cn } from '@/lib/cn';
import { peekFile } from '@/lib/file-peek';
import { exploreBucket } from '@/lib/explore-tools';
import { describeToolEvent } from '../ToolCallCard';
import { pluralKey, useT, type TranslationKey } from '@/i18n';

/**
 * ExploreGroup — a consecutive run of explore-class tool calls rendered as
 * ONE counted row (opencode's "Gathered context" register):
 *
 *   ▸ Explored   4 read · 2 search · 1 list
 *
 * While any call is in flight the title shimmers as "Exploring…" and the
 * counts tick up live. Expanding reveals one BODYLESS line per call — verb +
 * target + arg chips; a row with a file path opens the FilePeek overlay.
 * Errors surface inline on their row (message excerpt, red) since there is
 * no disclosure body to hide them in.
 */

interface Props {
  toolCallIds: string[];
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
  const skip = new Set(['path', 'pattern', 'query', 'symbol', 'name', 'filePath']);
  return Object.entries(input)
    .filter(([key]) => !skip.has(key))
    .flatMap(([key, value]) => {
      if (typeof value === 'string' && value.length <= 40) return [`${key}=${value}`];
      if (typeof value === 'number' || typeof value === 'boolean') return [`${key}=${value}`];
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

function rowPath(tool: ToolCallView): string | null {
  const p = tool.finalInput?.['path'];
  return typeof p === 'string' && p.length > 0 ? p : null;
}

function errorExcerpt(tool: ToolCallView): string | null {
  if (!(tool.isError || tool.status === 'error') || !tool.result) return null;
  return tool.result.split('\n')[0]!.slice(0, 140);
}

function ExploreGroupInner({ toolCallIds }: Props) {
  const tt = useT();
  const toolCalls = useChat((s) => s.toolCalls);
  const [expanded, setExpanded] = useState(false);

  const tools = toolCallIds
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

  if (tools.length === 0) return null;

  const errorCount = tools.filter((t) => t.isError || t.status === 'error').length;
  const title = tt(running ? 'explore.exploring' : 'explore.explored');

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
        <span className={cn('vlm-tool-event-label', running && 'vlm-thinking-shimmer')}>
          {title}
        </span>
        <span className="vlm-explore-counts">{summaryCounts(tools, tt)}</span>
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
            {tools.map((tool) => {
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
                    {...(clickable
                      ? {
                          role: 'button',
                          tabIndex: 0,
                          title: tt('explore.preview', { path }),
                          onClick: () => peekFile(path),
                          onKeyDown: (e: ReactKeyboardEvent) => {
                            if (e.key === 'Enter') peekFile(path);
                          },
                        }
                      : {})}
                  >
                    <span
                      className={cn(
                        'vlm-explore-row-label',
                        isRunning && 'vlm-thinking-shimmer',
                        error && 'vlm-explore-row-label--error'
                      )}
                    >
                      {describeToolEvent(tool, isRunning)}
                    </span>
                    {chips.map((chip, i) => (
                      <span key={i} className="vlm-explore-row-arg">{chip}</span>
                    ))}
                    {meta && <span className="vlm-explore-row-meta">{meta}</span>}
                  </div>
                  {error && <div className="vlm-explore-row-error">{error}</div>}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

export const ExploreGroup = memo(ExploreGroupInner);
