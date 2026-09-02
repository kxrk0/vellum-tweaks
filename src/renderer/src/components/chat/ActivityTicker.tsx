import { memo, useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronRight, Loader2 } from 'lucide-react';
import { useChat, type AssistantTurn, type ToolCallView } from '@/stores/chat';
import { cn } from '@/lib/cn';
import { pluralKey, useT } from '@/i18n';
import { describeToolEvent } from '../ToolCallCard';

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
 * while the rows above it piled up.
 *
 * The slot is keyed on the STEP, not on the label text: the running call's
 * id, or the gap phase between calls. Two reads of the same file in a row
 * carry the same words, and keying on the words left the second one
 * motionless — the sandbox trace shows exactly that sequence.
 *
 * Every word in the slot is a thing that happened. The call in flight names
 * itself; an open thinking block says "Thinking" (its own header shimmers,
 * but inside this ticker's collapsed body nobody can see it); and the wait
 * between a result and the model's next token keeps the LAST step on screen
 * in the past tense — "Read package.json" — with the spinner still turning.
 * That wait used to be filled with phrases ("Getting started", "Deciding the
 * next step") that described nothing the harness knew; the reader watched
 * fiction fade in and out between real steps. While the answer streams the
 * ticker goes quiet — spinner off, no word, count and chevron only — because
 * the answer is its own proof of life. A turn with no tool steps has no
 * ticker at all: the thinking block is its own row, and one row does not
 * need a second row announcing it.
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

interface Step {
  /** Identity of the moment — changes on every step, even a repeated label. */
  key: string;
  /** What the slot says. Null when the answer is streaming: nothing to say. */
  label: string | null;
}

function ActivityTickerInner({ turn, toolIds, children }: Props) {
  const tt = useT();
  const toolCalls = useChat((s) => s.toolCalls);
  const tools = toolIds.map((id) => toolCalls[id]).filter((t): t is ToolCallView => Boolean(t));
  const running = tools.find((t) => t.status === 'pending' || t.status === 'running');
  const last = turn.body.length > 0 ? turn.body[turn.body.length - 1] : undefined;
  const thinkingOpen = !running && last?.kind === 'thinking' && !last.endedAt;
  const answering = !running && !thinkingOpen && last?.kind === 'text' && last.text.trim().length > 0;
  const lastDone = [...tools].reverse().find((t) => t.status !== 'pending' && t.status !== 'running');

  const step: Step = running
    ? { key: `tool:${running.id}`, label: describeToolEvent(running, true) }
    : thinkingOpen
      ? { key: 'thinking', label: tt('status.thinking') }
      : answering || !lastDone
        ? { key: 'quiet', label: null }
        : { key: `done:${lastDone.id}`, label: describeToolEvent(lastDone, false) };

  // Two layers: the word arriving and the word leaving. Keyed on the step, so
  // a repeated label still moves.
  const [slot, setSlot] = useState<{ key: string; cur: string | null; prev: string | null }>({
    key: step.key,
    cur: step.label,
    prev: null,
  });
  const clearTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (step.key === slot.key) return;
    setSlot((s) => ({ key: step.key, cur: step.label, prev: s.cur }));
    if (clearTimer.current) clearTimeout(clearTimer.current);
    clearTimer.current = setTimeout(() => {
      setSlot((s) => (s.prev === null ? s : { ...s, prev: null }));
    }, EXIT_MS);
    return () => {
      if (clearTimer.current) clearTimeout(clearTimer.current);
    };
    // slot.key is read, not tracked: this effect exists to react to the step.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step.key]);

  const [expanded, setExpanded] = useState(false);
  const errorCount = tools.filter((t) => t.isError || t.status === 'error').length;
  const steps = tools.length;

  // No tool steps, no ticker. Thinking is its own row; a reply is its own
  // proof of life.
  if (steps === 0) return null;

  const quiet = answering;
  const title = slot.cur ?? tt(pluralKey('ticker.steps', steps), { count: steps });

  return (
    <div className="vlm-ticker">
      <button
        type="button"
        className="vlm-tool-event-header vlm-ticker-header"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        aria-label={tt('explore.ariaSteps', { title, count: steps })}
      >
        <Loader2
          className={cn('vlm-tool-event-icon', !quiet && 'animate-spin')}
          strokeWidth={1.7}
        />
        <span className="vlm-ticker-slot" aria-live="polite" aria-atomic="true">
          {slot.prev !== null && (
            <span key={`out-${slot.key}`} className="vlm-ticker-word vlm-ticker-word--out" aria-hidden>
              {slot.prev}…
            </span>
          )}
          {slot.cur !== null && (
            <span key={`in-${slot.key}`} className="vlm-ticker-word vlm-ticker-word--in vlm-status-word">
              {slot.cur}…
            </span>
          )}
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
