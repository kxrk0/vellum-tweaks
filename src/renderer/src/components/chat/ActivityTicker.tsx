import { memo, useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronRight, Loader2 } from 'lucide-react';
import { useChat, type AssistantTurn, type ToolCallView } from '@/stores/chat';
import { cn } from '@/lib/cn';
import { pluralKey, useT } from '@/i18n';
import { describeToolEvent } from '../ToolCallCard';
import { useTurnPhase } from '../message/AssistantBody';

/**
 * ActivityTicker — the ONE live line of a streaming turn.
 *
 * While a turn runs, every step it takes — a read, a write, a command, a
 * search, a pause to think — passes through this single slot: the new label
 * rises in while the previous one lifts out and fades. Nothing below it grows.
 * When the turn ends the ticker is gone and the settled "Worked 12s · 7 tools"
 * fold takes its place, so the reader sees one moving line during the run and
 * one quiet summary after it.
 *
 * What this replaces: the live label sat in the header of the LAST activity
 * group, and a write or a command split groups, so each split opened a new
 * header lower on the page and the "live" line walked down with every step
 * while the rows above it piled up. Two more defects rode along — a label
 * identical to the previous one ("Read package.json" twice in a row) did not
 * animate at all, because the slot was keyed on its text; and the old label
 * never faded, it vanished. The slot here is keyed on a step counter, and the
 * outgoing word gets its own exit.
 *
 * The full step list is still there, behind the chevron: the same rows the
 * settled fold shows, rendered by the parent so the two views cannot drift.
 */

interface Props {
  turn: AssistantTurn;
  /** Every tool id in the order it happened — reads AND writes AND commands. */
  toolIds: readonly string[];
  /** The step rows for the expanded view, rendered by the parent. */
  children?: ReactNode;
}

const EXIT_MS = 220;

function liveLabelFor(
  tools: ToolCallView[],
  phase: string | null
): string | null {
  const running = tools.find((t) => t.status === 'pending' || t.status === 'running');
  if (running) return describeToolEvent(running, true);
  return phase;
}

function ActivityTickerInner({ turn, toolIds, children }: Props) {
  const tt = useT();
  const toolCalls = useChat((s) => s.toolCalls);
  const tools = toolIds.map((id) => toolCalls[id]).filter((t): t is ToolCallView => Boolean(t));
  const phase = useTurnPhase(turn);
  const label = liveLabelFor(tools, phase) ?? tt('status.starting');

  // Two layers: the word arriving and the word leaving. Keyed on a step
  // counter, not on the text, so a repeated label still moves.
  const [slot, setSlot] = useState<{ id: number; cur: string; prev: string | null }>({
    id: 0,
    cur: label,
    prev: null,
  });
  const clearTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (label === slot.cur) return;
    setSlot((s) => ({ id: s.id + 1, cur: label, prev: s.cur }));
    if (clearTimer.current) clearTimeout(clearTimer.current);
    clearTimer.current = setTimeout(() => {
      setSlot((s) => (s.prev === null ? s : { ...s, prev: null }));
    }, EXIT_MS);
    return () => {
      if (clearTimer.current) clearTimeout(clearTimer.current);
    };
    // slot.cur is read, not tracked: this effect exists to react to `label`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [label]);

  const [expanded, setExpanded] = useState(false);
  const errorCount = tools.filter((t) => t.isError || t.status === 'error').length;
  const steps = tools.length;

  return (
    <div className="vlm-ticker">
      <button
        type="button"
        className="vlm-tool-event-header vlm-ticker-header"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        aria-label={tt('explore.ariaSteps', { title: label, count: steps })}
      >
        <Loader2 className="vlm-tool-event-icon animate-spin" strokeWidth={1.7} />
        <span className="vlm-ticker-slot" aria-live="polite" aria-atomic="true">
          {slot.prev !== null && (
            <span key={`out-${slot.id}`} className="vlm-ticker-word vlm-ticker-word--out" aria-hidden>
              {slot.prev}…
            </span>
          )}
          <span key={`in-${slot.id}`} className="vlm-ticker-word vlm-ticker-word--in vlm-status-word">
            {slot.cur}…
          </span>
        </span>
        {steps > 0 && (
          <span className="vlm-explore-counts">
            {tt(pluralKey('ticker.steps', steps), { count: steps })}
            {errorCount > 0 && ` · ${tt(pluralKey('explore.failed', errorCount), { count: errorCount })}`}
          </span>
        )}
        {children !== undefined && (
          <ChevronRight className={cn('vlm-tool-event-chev', expanded && 'is-open')} />
        )}
      </button>
      {children !== undefined && (
        <div className={cn('vlm-cot-collapse', expanded && 'is-open')} aria-hidden={!expanded}>
          <div className="overflow-hidden">
            <div className="vlm-ticker-steps">{children}</div>
          </div>
        </div>
      )}
    </div>
  );
}

export const ActivityTicker = memo(ActivityTickerInner);
