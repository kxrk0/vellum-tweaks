import { useEffect, useState } from 'react';
import { useChat, type ToolCallView } from '@/stores/chat';
import { t } from '@/i18n';
import { describeToolEvent } from '../ToolCallCard';
import { useSubagents } from '@/stores/subagents';
import { liveStepOf } from '@/lib/subagent-live';
import type { SubagentSummary } from '@shared/types';
import type { ChatTimelineState } from '@/lib/chat-reducer';

/**
 * LiveLine — "✳ 1m 12s · Running npm test" — the one place that says what
 * the run is doing right now, in the Claude Code register: at the foot of
 * the streaming reply, so it rides down the page with the words (user call
 * 2026-09-02 — it sat under the composer first, and the eye had to leave
 * the text to find it).
 *
 * Every phrase is derived from state, never from a timer: the tool in flight
 * names itself; an open thinking block is "Thinking"; a streaming reply is
 * "Writing"; and the gap between a result and the model's first token — the
 * one moment nothing on screen is moving — is "Waiting for Vellum": the
 * product answers, whichever model it is running (user call 2026-09-02 — a
 * 40-character model id in the status line was noise). The ticker in the timeline shows tool STEPS; this line shows the
 * turn's STATE. They read the same store, so they cannot disagree.
 */
/**
 * The V — the app's own mark in the status line, where a spinning asterisk
 * read as Claude Code's. Two strokes of different weight meeting at the
 * foot, so it is a letter and not a chevron; it breathes rather than turns.
 */
function VellumMark() {
  return (
    <svg
      className="vlm-live-line-mark"
      width="12"
      height="12"
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden
    >
      <path d="M2.5 2.5 L8 13.5" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
      <path d="M8 13.5 L13.5 2.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  );
}

/** The phase of a dispatch, from the parent's side of it. */
function dispatchPhase(
  call: ToolCallView,
  subagents: readonly SubagentSummary[],
  transcripts: Record<string, ChatTimelineState | undefined>
): string {
  const kindRaw = call.finalInput?.['subagent_type'];
  const kind = typeof kindRaw === 'string' && kindRaw.trim() ? kindRaw.trim() : 'explore';
  const child = subagents.find((sa) => sa.parentToolId === call.id);
  if (!child) return t('live.briefing', { kind });
  if (child.status === 'running' || child.status === 'pending') {
    const step = liveStepOf(transcripts[child.id]);
    return step ? `${kind}: ${step.label}` : t('live.childStarting', { kind });
  }
  return t('live.childReport', { kind });
}

export function LiveLine() {
  const busy = useChat((s) => s.busy);
  const turns = useChat((s) => s.turns);
  const toolCalls = useChat((s) => s.toolCalls);
  const subagents = useSubagents((s) => s.subagents);
  const transcripts = useSubagents((s) => s.transcripts);
  const last = turns[turns.length - 1];
  const turn = last?.kind === 'assistant' && last.turn.streaming ? last.turn : null;

  const [, tick] = useState(0);
  useEffect(() => {
    if (!turn?.startedAt) return;
    const id = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [turn?.startedAt]);

  if (!busy || !turn) return null;

  const running = turn.toolCallIds
    .map((id) => toolCalls[id])
    .find((t): t is ToolCallView => !!t && (t.status === 'pending' || t.status === 'running'));
  // A running new_task is a child doing the work. The row above already says
  // "Dispatching a subagent"; this line tells the phase of that event, in
  // order: the brief, the start, the child's own steps, the report.
  const child = running?.name === 'new_task' ? dispatchPhase(running, subagents, transcripts) : null;
  const lastBlock = turn.body[turn.body.length - 1];
  const phase = child
    ? child
    : running
    ? describeToolEvent(running, true)
    : lastBlock?.kind === 'thinking' && !lastBlock.endedAt
      ? t('status.thinking')
      : lastBlock?.kind === 'text' && lastBlock.text.trim()
        ? t('status.writing')
        : t('status.waitingFor');

  const elapsed = turn.startedAt ? formatElapsed(Date.now() - turn.startedAt) : null;

  return (
    <span className="vlm-live-line" role="status" aria-live="polite" aria-atomic="true">
      <VellumMark />
      {elapsed && <span>{elapsed}</span>}
      {elapsed && <span aria-hidden>·</span>}
      <span className="vlm-live-line-phase">{phase}…</span>
    </span>
  );
}

/** "12s", "1m 05s" — the register of the settled "Worked 1m 5s" fold. */
export function formatElapsed(ms: number): string {
  const secs = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(secs / 60);
  return mins > 0 ? `${mins}m ${String(secs % 60).padStart(2, '0')}s` : `${secs}s`;
}
