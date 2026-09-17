import { useMemo, useState } from 'react';
import { ChevronDown, Check } from 'lucide-react';
import { useChat } from '@/stores/chat';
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
/**
 * The last answer, kept against the two inputs that produced it.
 *
 * This runs as a store SELECTOR, so it is called on every write to the store
 * — and a conversation with no plan in it has no early exit: it walks every
 * turn and every tool call before answering null. Most writes touch neither
 * `turns` nor `toolCalls` (busy, draft, model, the sessions map), and for
 * those the scan is pure waste.
 *
 * Keying on the `turns` IDENTITY looked right and defeated the memo on the one
 * path that matters. Every `text-delta` rebuilds the turns array
 * (`mutateLastAssistant` does `state.turns.slice()`), so a streaming answer
 * missed the memo on every chunk and rescanned the whole conversation — and in
 * a conversation where the model never called `update_plan`, which is the
 * common case, that full walk returns null every time.
 *
 * What the answer actually depends on is narrower: the `toolCalls` map, and
 * which turns hold which call ids. A text-delta changes neither — it replaces
 * the array and the assistant object, and carries `toolCallIds` and
 * `state.toolCalls` across by reference. So the key is:
 *
 *   toolCalls identity — a new call, or any change to one, replaces this map
 *   turns.length       — a turn appended or the list truncated
 *   last turn's id     — `editTurnAt` truncates to an index and appends a
 *                        fresh user turn, which can leave the length unchanged
 *                        while the content differs; the new id catches that
 *
 * Every write that can change the answer moves at least one of the three.
 */
let planMemo: {
  toolCalls: unknown;
  length: number;
  lastTurnId: string | null;
  result: ReturnType<typeof useChat.getState>['toolCalls'][string] | null;
} | null = null;

/** Scans performed, for the test that proves a streamed chunk does not rescan.
 *  Not read by the app. */
export let planScanCount = 0;
export function resetPlanScanCount(): void {
  planScanCount = 0;
  planMemo = null;
}

/** The newest successful `update_plan` call in the conversation, or null. */
export function lastPlanCall(
  turns: ReturnType<typeof useChat.getState>['turns'],
  toolCalls: ReturnType<typeof useChat.getState>['toolCalls']
): ReturnType<typeof useChat.getState>['toolCalls'][string] | null {
  const lastTurnId = turns.length > 0 ? turns[turns.length - 1]!.turn.id : null;
  if (
    planMemo &&
    planMemo.toolCalls === toolCalls &&
    planMemo.length === turns.length &&
    planMemo.lastTurnId === lastTurnId
  ) {
    return planMemo.result;
  }
  planScanCount++;
  const result = scanForPlanCall(turns, toolCalls);
  planMemo = { toolCalls, length: turns.length, lastTurnId, result };
  return result;
}

function scanForPlanCall(
  turns: ReturnType<typeof useChat.getState>['turns'],
  toolCalls: ReturnType<typeof useChat.getState>['toolCalls']
): ReturnType<typeof useChat.getState>['toolCalls'][string] | null {
  for (let i = turns.length - 1; i >= 0; i--) {
    const t = turns[i]!;
    if (t.kind !== 'assistant') continue;
    for (let j = t.turn.toolCallIds.length - 1; j >= 0; j--) {
      const call = toolCalls[t.turn.toolCallIds[j]!];
      if (!call || call.name !== 'update_plan' || call.isError || call.status === 'error') continue;
      if (stepsOf(call.finalInput).length > 0) return call;
    }
  }
  return null;
}

export function currentPlanSteps(
  turns: ReturnType<typeof useChat.getState>['turns'],
  toolCalls: ReturnType<typeof useChat.getState>['toolCalls']
): PlanStep[] {
  const call = lastPlanCall(turns, toolCalls);
  return call ? stepsOf(call.finalInput) : [];
}

export function PlanDock() {
  const tt = useT();
  /**
   * The CALL that carries the plan, not the plan.
   *
   * A selector has to return something stable, and `currentPlanSteps` builds
   * fresh objects every time it runs — returned from the selector directly it
   * never compared equal, not even shallowly, and the dock re-rendered itself
   * forever ("Maximum update depth exceeded", user report 2026-09-14). The
   * tool call is a stable reference that changes exactly when the plan does,
   * so it is what the subscription watches and what the memo is keyed on.
   */
  const planCall = useChat((s) => lastPlanCall(s.turns, s.toolCalls));
  const steps = useMemo(() => (planCall ? stepsOf(planCall.finalInput) : []), [planCall]);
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
