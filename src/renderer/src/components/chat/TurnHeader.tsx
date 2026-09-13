import { useEffect, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import type { AssistantTurn } from '@/stores/chat';
import { useT } from '@/i18n';
import { formatElapsed } from '@/lib/format-elapsed';
import { cn } from '@/lib/cn';

/**
 * "Working for 12s" over a turn that is doing things — while it runs, a
 * hairline and the time, the steps open beneath. "Worked for 41s" once it is
 * done — and then it IS the fold (user call 2026-09-06): the steps close
 * under it, the answer stands alone, the chevron opens them again.
 */
export function TurnHeader({
  turn,
  open,
  onToggle,
  awaiting = false,
}: {
  turn: AssistantTurn;
  open: boolean;
  onToggle?: () => void;
  /** The turn ended by ASKING something. It is paused, not finished. */
  awaiting?: boolean;
}) {
  const tt = useT();
  const live = turn.streaming;
  const [, tick] = useState(0);
  useEffect(() => {
    if (!live) return;
    const id = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [live]);
  const start = turn.startedAt ?? 0;
  const end = live ? Date.now() : (turn.endedAt ?? start);
  // The clock stops when the question lands, deliberately: the reader's own
  // thinking time is not work the turn did, and letting it run would report a
  // ten-minute turn for a model that answered in nine seconds.
  const time = formatElapsed(Math.max(0, end - start));
  // Three states, because there are three. A turn holding a question is
  // neither running nor done — saying "Worked for 19s" over a question still
  // on screen tells the reader the run is over while it waits on them.
  const label = tt(
    live ? 'turn.workingFor' : awaiting ? 'turn.awaitingAnswer' : 'turn.workedFor',
    { time }
  );
  // A paused turn is not foldable: its question is on screen and the work
  // behind it is the context for answering. Everything else is — including a
  // RUNNING turn, since the run now folds itself once the model stops
  // stepping and starts explaining, and the reader needs a way back in.
  if (awaiting || !onToggle) {
    return <div className={cn('vlm-turn-head', (live || awaiting) && 'is-live')}>{label}</div>;
  }
  return (
    <button
      type="button"
      className={cn('vlm-turn-head vlm-turn-head--fold', open && 'is-open', live && 'is-live')}
      onClick={onToggle}
      aria-expanded={open}
    >
      <ChevronRight size={12} strokeWidth={2} className="vlm-turn-head-chev" aria-hidden />
      {label}
    </button>
  );
}
