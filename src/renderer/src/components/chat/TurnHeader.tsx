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
export function TurnHeader({ turn, open, onToggle }: { turn: AssistantTurn; open: boolean; onToggle?: () => void }) {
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
  const label = tt(live ? 'turn.workingFor' : 'turn.workedFor', { time });
  if (live || !onToggle) {
    return <div className={cn('vlm-turn-head', live && 'is-live')}>{label}</div>;
  }
  return (
    <button type="button" className={cn('vlm-turn-head vlm-turn-head--fold', open && 'is-open')} onClick={onToggle} aria-expanded={open}>
      <ChevronRight size={12} strokeWidth={2} className="vlm-turn-head-chev" aria-hidden />
      {label}
    </button>
  );
}
