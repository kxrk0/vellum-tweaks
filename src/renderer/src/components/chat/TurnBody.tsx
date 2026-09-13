import { useEffect, useState, type ReactNode } from 'react';
import { TurnHeader } from './TurnHeader';
import type { AssistantTurn } from '@/stores/chat';
import { turnStepsOpen, ANSWER_DWELL_MS } from '@/lib/turn-fold';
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

  useEffect(() => {
    if (!answering || !turn.streaming) {
      setDwelt(false);
      return;
    }
    const id = setTimeout(() => setDwelt(true), ANSWER_DWELL_MS);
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
