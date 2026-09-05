import { useEffect, useState } from 'react';
import type { AssistantTurn } from '@/stores/chat';
import { useT } from '@/i18n';
import { formatElapsed } from '@/lib/format-elapsed';

/**
 * "Working for 12s" over a turn that is doing things, "Worked for 41s" once it
 * is done — a hairline and the time, nothing else. The time used to live in a
 * separate live line at the foot of the reply ("V 12s · Creating x"); the step
 * itself is now a row in the list, so the header carries only the clock.
 * Not a fold: the rows below keep their own.
 */
export function TurnHeader({ turn }: { turn: AssistantTurn }) {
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
  const time = formatElapsed(Math.max(0, end - start));
  return (
    <div className={`vlm-turn-head${live ? ' is-live' : ''}`}>
      {tt(live ? 'turn.workingFor' : 'turn.workedFor', { time })}
    </div>
  );
}
