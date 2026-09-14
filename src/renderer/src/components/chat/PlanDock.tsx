import { useState } from 'react';
import { ChevronDown, Check } from 'lucide-react';
import { useChat } from '@/stores/chat';
import { useShallow } from 'zustand/react/shallow';
import { stepsOf, type PlanStep } from './PlanChecklist';
import { pluralKey, useT } from '@/i18n';
import { cn } from '@/lib/cn';

/**
 * PlanDock — the model's to-do list as the composer's upper piece (user
 * call 2026-09-06, opencode's register): a header line "2 of 5 done", a
 * chevron, and beneath it the steps, one line each, the finished ones
 * struck. The list is whatever the LAST successful `update_plan` in the
 * conversation sent; it used to sit inline under a transcript line and
 * scroll away with it. Folded by default while every step is still
 * pending or all are done; open while work is under way.
 */
export function currentPlanSteps(
  turns: ReturnType<typeof useChat.getState>['turns'],
  toolCalls: ReturnType<typeof useChat.getState>['toolCalls']
): PlanStep[] {
  for (let i = turns.length - 1; i >= 0; i--) {
    const t = turns[i]!;
    if (t.kind !== 'assistant') continue;
    for (let j = t.turn.toolCallIds.length - 1; j >= 0; j--) {
      const call = toolCalls[t.turn.toolCallIds[j]!];
      if (!call || call.name !== 'update_plan' || call.isError || call.status === 'error') continue;
      const steps = stepsOf(call.finalInput);
      if (steps.length > 0) return steps;
    }
  }
  return [];
}

export function PlanDock() {
  const tt = useT();
  // The plan itself, compared by value. Both inputs get a new identity on
  // every streamed delta, so a useMemo over them recomputed and re-rendered
  // the dock sixty times a second to arrive at the same list — and the dock
  // sits above the composer in every chat, plan or no plan.
  const steps = useChat(useShallow((s) => currentPlanSteps(s.turns, s.toolCalls)));
  const done = steps.filter((s) => s.status === 'completed').length;
  const [folded, setFolded] = useState<boolean | null>(null);
  if (steps.length === 0) return null;
  const live = steps.find((s) => s.status === 'in_progress') ?? null;
  // Folded by default: the head names the step under way, in the light the
  // welcome's question wears (user call 2026-09-06). Open only on request.
  const open = folded === null ? false : !folded;
  const count = tt(pluralKey('todo.count', steps.length), { done, count: steps.length });

  return (
    <section className="vlm-todo" aria-label={tt('todo.aria')}>
      <button type="button" className="vlm-todo-head" onClick={() => setFolded(open)} aria-expanded={open}>
        {live && !open ? (
          <span className="vlm-todo-live">
            <span className="vlm-todo-live-text">{live.title}</span>
            <span className="vlm-todo-count">{count}</span>
          </span>
        ) : (
          <span className="vlm-todo-count">{count}</span>
        )}
        <ChevronDown size={12} strokeWidth={2} className={cn('vlm-todo-chev', open && 'is-open')} aria-hidden />
      </button>
      {open && (
        <ul className="vlm-todo-list">
          {steps.map((s, i) => (
            <li key={i} className="vlm-todo-step" data-status={s.status}>
              <span className="vlm-todo-box" aria-hidden>
                {s.status === 'completed' && <Check className="h-2.5 w-2.5" strokeWidth={2.5} />}
                {s.status === 'in_progress' && <span className="vlm-todo-dot" />}
              </span>
              <span className="vlm-todo-title">{s.title}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
