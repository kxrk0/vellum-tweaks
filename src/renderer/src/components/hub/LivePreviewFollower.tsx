import { useEffect, useRef } from 'react';
import { useChat } from '@/stores/chat';
import { useInspect } from '@/stores/inspect';
import { useLayout } from '@/stores/layout';
import { useLivePreview } from '@/stores/live-preview';
import { segmentBody, type ActivityMember } from '@/lib/activity-run';
import { presentRun } from '@/lib/run-present';

/**
 * LivePreviewFollower — headless. While live preview is on and a turn is
 * running, it keeps the rail's Inspect tab pointed at the newest step, so the
 * work can be watched as it happens instead of opened after it is over.
 *
 * Three rules keep it from being a nuisance:
 *  - It only follows while the turn is streaming. When the turn settles it
 *    stops moving and leaves the last step selected, so whatever you were
 *    looking at when it finished is still there.
 *  - It never pulls you off another tab. If the rail is on Git or Terminal,
 *    the follower waits; the toggle is an offer, not a seizure.
 *  - It re-selects only when the newest step actually CHANGES. The chat store
 *    updates on every streamed chunk, and re-opening the run on each of those
 *    would rebuild the panel dozens of times a second.
 */

/**
 * The members of the last stretch of work in the running turn, if any.
 *
 * Thinking counts. It used to be skipped, and thinking is what a turn does
 * FIRST — so the follower sat still through the one part of a turn a person
 * most wants to watch and only woke up once a tool had run, if one ever did
 * (user report 2026-09-14: "it starts thinking and nothing happens").
 */
function runningMembers(body: readonly unknown[]): ActivityMember[] | null {
  const segments = segmentBody(body as Parameters<typeof segmentBody>[0]);
  for (let i = segments.length - 1; i >= 0; i -= 1) {
    const segment = segments[i]!;
    if (segment.kind === 'activity') return segment.members;
    // A lone call or a lone thought is a stretch of one — worth following too,
    // or a turn that has taken exactly one step so far would not be watchable.
    if (segment.kind === 'tool') return [{ kind: 'tool', id: segment.id }];
    if (segment.kind === 'thinking') {
      return [
        {
          kind: 'thinking',
          text: segment.text,
          startedAt: segment.startedAt,
          ...(segment.endedAt !== undefined ? { endedAt: segment.endedAt } : {}),
        },
      ];
    }
  }
  return null;
}

export function LivePreviewFollower() {
  const enabled = useLivePreview((s) => s.enabled);
  const busy = useChat((s) => s.busy);
  const turns = useChat((s) => s.turns);
  const toolCalls = useChat((s) => s.toolCalls);
  const openRun = useInspect((s) => s.openRun);
  const select = useInspect((s) => s.select);

  /** The step key we last pointed at — the guard against per-chunk churn. */
  const lastKey = useRef<string | null>(null);
  /** Whether this run has been surfaced yet (the one time we open the tab). */
  const surfaced = useRef(false);

  useEffect(() => {
    if (!enabled || !busy) {
      if (!busy) {
        lastKey.current = null;
        surfaced.current = false;
      }
      return;
    }

    const last = turns[turns.length - 1];
    if (!last || last.kind !== 'assistant') return;
    const members = runningMembers(last.turn.body);
    if (!members || members.length === 0) return;

    const run = presentRun(members, toolCalls);
    const newest = run.steps[run.steps.length - 1];
    if (!newest) return;

    const railTab = useLayout.getState().railTab;

    if (!surfaced.current) {
      // The toggle IS the consent. It used to refuse whenever the rail was
      // open on another tab — which is the normal case, the Browser tab — so
      // turning live preview on did nothing at all and the user had to open
      // Inspect by hand, which is the one thing the toggle exists to avoid.
      // Once per run, it opens.
      surfaced.current = true;
      lastKey.current = newest.key;
      openRun(members, newest.key);
      return;
    }

    // After that it follows only while the reader is still there: switching
    // to Git or Terminal mid-run stops it, and coming back resumes it.
    if (railTab !== 'inspect') return;
    if (newest.key === lastKey.current) return;
    lastKey.current = newest.key;
    openRun(members, newest.key);
    select(newest.key);
  }, [enabled, busy, turns, toolCalls, openRun, select]);

  return null;
}
