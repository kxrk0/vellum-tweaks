import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, act, cleanup } from '@testing-library/react';
import { TurnBody } from './TurnBody';
import { ANSWER_DWELL_MS, WORK_RESUMED_MS } from '@/lib/turn-fold';
import type { AssistantTurn } from '@/stores/chat';

/**
 * The run block pulsed open and shut for the whole turn.
 *
 * Reported 2026-09-21, while the model kept its plan up to date: the steps
 * vanish, the block collapses to its header, and a moment later everything is
 * back and the work carries on. It is not the reducer — a replay of a real
 * `update_plan` iteration keeps the turn open (see lib/plan-turn-flicker) —
 * it is the DWELL in this component.
 *
 * The shape that does it is the one the model makes every time it maintains a
 * plan: prose, a small step, prose, a small step. Each stretch of prose is a
 * candidate closing answer, so after ANSWER_DWELL_MS the block folds; each
 * step says work resumed, so after WORK_RESUMED_MS it opens again. A plan
 * updated once an iteration pulses it about once every one and a half
 * seconds.
 *
 * The rule those two timers were written for still holds — fold when the model
 * stops working and starts explaining, open when work resumes. What is added
 * is that a fold is a PREDICTION that the run is over, and a prediction the
 * next step disproves may not be made again in the same turn.
 */

const turn = (over: Partial<AssistantTurn> = {}): AssistantTurn =>
  ({
    id: 'a1',
    thinking: '',
    text: '',
    toolCallIds: [],
    body: [],
    streaming: true,
    startedAt: Date.now(),
    ...over,
  }) as AssistantTurn;

const shut = (): boolean =>
  document.querySelector('.vlm-turn-steps')!.className.includes('is-shut');

/** Render once, then drive it the way a turn really arrives. */
function mount(answering: boolean, stepCount: number) {
  const view = render(
    <TurnBody
      turn={turn()}
      hasSteps
      awaiting={false}
      answering={answering}
      stepCount={stepCount}
      activity={<div>steps</div>}
      answer={<div>answer</div>}
    />
  );
  const update = (a: boolean, n: number): void => {
    view.rerender(
      <TurnBody
        turn={turn()}
        hasSteps
        awaiting={false}
        answering={a}
        stepCount={n}
        activity={<div>steps</div>}
        answer={<div>answer</div>}
      />
    );
  };
  return update;
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

describe('the fold is a prediction, made once', () => {
  it('folds when the model stops stepping and starts explaining', () => {
    const update = mount(false, 1);
    expect(shut()).toBe(false);
    update(true, 2);
    act(() => { vi.advanceTimersByTime(ANSWER_DWELL_MS + 10); });
    expect(shut()).toBe(true);
  });

  it('opens again when work resumes — the steps are what matter then', () => {
    const update = mount(true, 1);
    act(() => { vi.advanceTimersByTime(ANSWER_DWELL_MS + 10); });
    expect(shut()).toBe(true);
    update(false, 2);
    act(() => { vi.advanceTimersByTime(WORK_RESUMED_MS + 10); });
    expect(shut()).toBe(false);
  });

  it('does NOT fold a second time — prose, step, prose, step does not pulse', () => {
    // The plan-maintenance shape. Before this the block folded on every
    // stretch of prose and opened on every step, all turn long.
    const update = mount(true, 1);
    act(() => { vi.advanceTimersByTime(ANSWER_DWELL_MS + 10); });
    expect(shut()).toBe(true);

    update(false, 2);                                   // update_plan lands
    act(() => { vi.advanceTimersByTime(WORK_RESUMED_MS + 10); });
    expect(shut()).toBe(false);

    for (let i = 0; i < 4; i++) {
      update(true, 3 + i * 2);                          // narration
      act(() => { vi.advanceTimersByTime(ANSWER_DWELL_MS + 10); });
      expect(shut(), 'refolded on narration round ' + i).toBe(false);
      update(false, 4 + i * 2);                         // another step
      act(() => { vi.advanceTimersByTime(WORK_RESUMED_MS + 10); });
      expect(shut()).toBe(false);
    }
  });

  it('still folds for good once the turn settles', () => {
    // The fold that matters is the one "Worked for" means, and it comes from
    // `streaming`, not from the dwell — so blocking the dwell cannot leave a
    // finished turn open.
    const view = render(
      <TurnBody
        turn={turn({ streaming: false, endedAt: Date.now() })}
        hasSteps
        awaiting={false}
        answering={false}
        stepCount={3}
        activity={<div>steps</div>}
        answer={<div>answer</div>}
      />
    );
    expect(view.container.querySelector('.vlm-turn-steps')!.className).toContain('is-shut');
  });
});
