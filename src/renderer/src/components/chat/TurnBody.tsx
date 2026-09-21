import { useEffect, useRef, useState, type ReactNode } from 'react';
import { TurnHeader } from './TurnHeader';
import type { AssistantTurn } from '@/stores/chat';
import {
  turnStepsOpen,
  ANSWER_DWELL_MS,
  WORK_RESUMED_MS,
  NO_FOLD_YET,
  mayPredictEnd,
  onPredictedEnd,
  onWorkResumed,
} from '@/lib/turn-fold';
import { cn } from '@/lib/cn';

/**
 * The head, the steps, and the answer — the three things a turn is, in the
 * order they happened.
 *
 * It owns the fold because the fold is stateful in two ways the parent has no
 * business carrying: the reader's own open/shut, and the dwell that decides
 * when the model has stopped working and started explaining
 * (see lib/turn-fold).
 */
export function TurnBody({
  turn,
  hasSteps,
  awaiting,
  answering,
  stepCount,
  activity,
  answer,
}: {
  turn: AssistantTurn;
  hasSteps: boolean;
  awaiting: boolean;
  /** The turn currently ends in prose — a candidate closing answer. */
  answering: boolean;
  /** How many segments the body has. A change here is a new step, which
   *  restarts the dwell and reopens the run. */
  stepCount: number;
  activity: ReactNode;
  answer: ReactNode;
}) {
  const [userOpened, setUserOpened] = useState(false);
  const [dwelt, setDwelt] = useState(false);
  // Whether the dwell has already called the end of this run and been proved
  // wrong. See `mayPredictEnd` — a ref, because it steers the next timer
  // rather than the current render.
  const memory = useRef(NO_FOLD_YET);

  useEffect(() => {
    if (!turn.streaming) {
      setDwelt(false);
      memory.current = NO_FOLD_YET;
      return;
    }
    if (answering) {
      // A prediction the next step already disproved is not made again: that
      // is what pulsed the block open and shut for a whole plan-driven turn
      // (user report 2026-09-21).
      if (!mayPredictEnd(memory.current)) return;
      const id = setTimeout(() => {
        memory.current = onPredictedEnd(memory.current);
        setDwelt(true);
      }, ANSWER_DWELL_MS);
      return () => clearTimeout(id);
    }
    // Work resumed. Reopening is right — that is when the steps matter — but
    // not INSTANTLY: at the end of a turn a model alternates prose and small
    // steps (write the summary, delete the scratch file, write the rest), and
    // an immediate reopen made the fold flap two or three times in the last
    // second of the run (user report 2026-09-14). A resumption has to last
    // longer than a beat to count as one; anything shorter stays folded, and
    // the header is still the way in.
    const id = setTimeout(() => {
      memory.current = onWorkResumed(memory.current);
      setDwelt(false);
    }, WORK_RESUMED_MS);
    return () => clearTimeout(id);
  }, [answering, turn.streaming, stepCount]);

  const open = turnStepsOpen({
    streaming: turn.streaming,
    awaiting,
    userOpened,
    answering: dwelt,
  });
  // A turn with no steps has nothing to fold, so the container must not clip.
  const shown = open || !hasSteps;

  return (
    <>
      {hasSteps && (
        <TurnHeader
          turn={turn}
          open={open}
          awaiting={awaiting}
          onToggle={() => setUserOpened((v) => !v)}
        />
      )}
      {/* The steps stay mounted so the fold can animate both ways: a grid row
          that goes 1fr → 0fr and back. */}
      <div className={cn('vlm-turn-steps', shown ? 'is-open' : 'is-shut')} aria-hidden={!shown}>
        <div className="vlm-turn-steps-inner">{activity}</div>
      </div>
      {answer}
    </>
  );
}
