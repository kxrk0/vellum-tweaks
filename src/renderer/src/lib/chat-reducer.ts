/**
 * Chat-timeline reducer — turns an AgentEvent stream into `{ turns, toolCalls }`.
 *
 * Extracted from the main chat store so it can also drive subagent transcripts
 * (each subagent gets its own `{ turns, toolCalls }` rebuilt from its forwarded
 * events). `useChat` keeps the rest of the chat state; this only owns the
 * conversation timeline.
 */

import type { AgentEvent } from './types';
import type { Turn, AssistantTurn, TurnBlock, ToolCallView } from '../stores/chat';

export interface ChatTimelineState {
  turns: Turn[];
  toolCalls: Record<string, ToolCallView>;
}

/** Trailing window kept for a tool's live stdout stream (~16 KB). */
const LIVE_OUTPUT_CAP = 16 * 1024;

/**
 * Whether to start ticking the "thinking…" timer for this turn. Only when the
 * reasoning *leads* the turn (nothing else has streamed in yet). Some models
 * (e.g. minimax via OpenRouter) stream their reasoning trace *after* the
 * text/tool output — we treat that as a collapsed trailing trace, not an
 * active thinking phase that would tick forever.
 */
export function shouldStartThinkingTimer(
  turn: Pick<AssistantTurn, 'thinkingStartedAt' | 'text' | 'toolCallIds'>
): boolean {
  return turn.thinkingStartedAt == null && turn.text.length === 0 && turn.toolCallIds.length === 0;
}

/**
 * Append a text delta to the ordered body, coalescing into the trailing text
 * run so a paragraph streamed across many deltas stays one block.
 *
 * It also reaches back OVER tool blocks whose calls have not started running.
 * Some providers mux one assistant message's content and tool_call deltas, so
 * the arrival order is content, tool_call, content, tool_call — and taking that
 * order literally cut a sentence into pieces with tool cards wedged between
 * them: "…package.json'ı incel" / read_package_json / "i" / git_status / "y" /
 * get_workspace_tree / "orum." The model wrote one sentence and asked for three
 * tools; only the transport interleaved them.
 *
 * A pending tool is one the model has merely REQUESTED — nothing has run, no
 * result has come back, so text on either side of it is the same breath. Once a
 * call starts executing the model has seen the world change, and the next text
 * is genuinely a new run: that is the case `pushTextBlock` was written for and
 * it still behaves that way. This is also what the turn is persisted as, so the
 * live view and the reloaded view finally agree.
 */
const TERMINAL_TOOLS = new Set(['attempt_completion', 'ask_followup_question']);

function pushTextBlock(
  body: TurnBlock[],
  text: string,
  toolCalls: Record<string, ToolCallView>
): TurnBlock[] {
  const last = body[body.length - 1];
  if (last && last.kind === 'text') {
    return [...body.slice(0, -1), { kind: 'text', text: last.text + text }];
  }

  let i = body.length - 1;
  while (i >= 0) {
    const block = body[i]!;
    if (block.kind !== 'tools') break;
    if (!block.ids.every((id) => (toolCalls[id]?.status ?? 'pending') === 'pending')) break;
    // A sign-off or a question is handled by the agent core and never
    // "executes", so it stays pending for good. Text that arrives after one
    // is a NEW iteration — the plan nudge sent the model back to work — not
    // the rest of a sentence the call interrupted. Merging it back landed
    // fresh narration above the sign-off, out of order (screenshot
    // 2026-09-06).
    if (block.ids.some((id) => TERMINAL_TOOLS.has(toolCalls[id]?.name ?? ''))) break;
    i--;
  }
  const target = i >= 0 ? body[i] : undefined;
  if (target && target.kind === 'text' && i < body.length - 1) {
    const merged: TurnBlock = { kind: 'text', text: target.text + text };
    return [...body.slice(0, i), merged, ...body.slice(i + 1)];
  }

  return [...body, { kind: 'text', text }];
}

// Append reasoning to the ordered body, extending the run only while it is
// still the last block. Once anything else lands, the next reasoning delta
// opens a NEW block — a turn that thinks, acts, then thinks again keeps both
// runs where they happened instead of appending the second onto the first.
function pushThinkingBlock(body: TurnBlock[], text: string): TurnBlock[] {
  const last = body[body.length - 1];
  if (last && last.kind === 'thinking') {
    return [...body.slice(0, -1), { ...last, text: last.text + text }];
  }
  return [...body, { kind: 'thinking', text, startedAt: Date.now() }];
}

/**
 * Stamp the trailing reasoning block as finished.
 *
 * Nothing ever did. `startedAt` was set on the block and `endedAt` never was,
 * so a reasoning row read its own liveness as "no end recorded" and shimmered
 * for the rest of the session — eight rows of a pulsing "Thinking…" under a
 * turn that had been over for minutes, and never the "Thought for 3s" the row
 * was built to show. The turn-level `thinkingEndedAt` existed, but the ROWS are
 * drawn from the body, and the body's blocks were never closed.
 *
 * A reasoning run ends the moment anything else arrives: text, a tool call, or
 * the end of the turn.
 */
function closeThinkingBlock(body: TurnBlock[]): TurnBlock[] {
  const last = body[body.length - 1];
  if (!last || last.kind !== 'thinking' || last.endedAt !== undefined) return body;
  return [...body.slice(0, -1), { ...last, endedAt: Date.now() }];
}

// Append a tool id to the ordered body, coalescing consecutive tool calls into
// one group → one Explore row, while a text run between them splits the groups.
function pushToolBlock(body: TurnBlock[], id: string): TurnBlock[] {
  const last = body[body.length - 1];
  if (last && last.kind === 'tools') {
    return [...body.slice(0, -1), { kind: 'tools', ids: [...last.ids, id] }];
  }
  return [...body, { kind: 'tools', ids: [id] }];
}

function openAssistantTurn(state: ChatTimelineState): Partial<ChatTimelineState> {
  const assistant: AssistantTurn = {
    id: `a-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    thinking: '',
    text: '',
    toolCallIds: [],
    body: [],
    streaming: true,
    startedAt: Date.now(),
  };
  // Close whatever was still open first. Two assistant turns can never be
  // writing at once, but this appended one and left the other marked
  // `streaming`, so both rendered as working: the old turn kept its "Working
  // for…" clock and its shimmer while the new one wrote underneath it.
  //
  // It needs the events to arrive out of step to show, which is why it sat
  // here unseen — `turn-end` normally lands well before the next
  // `turn-started`. The harness answering its own turn puts them in the same
  // rAF batch, and the app coalesces agent events per frame (user screenshot,
  // 2026-09-17).
  const now = Date.now();
  const turns = state.turns.map((t) =>
    t.kind === 'assistant' && t.turn.streaming
      ? {
          ...t,
          turn: {
            ...t.turn,
            streaming: false,
            endedAt: t.turn.endedAt ?? now,
            thinkingEndedAt:
              t.turn.thinkingStartedAt && !t.turn.thinkingEndedAt ? now : t.turn.thinkingEndedAt,
          },
        }
      : t
  );
  return { turns: [...turns, { kind: 'assistant', turn: assistant }] };
}

function mutateLastAssistant(
  state: ChatTimelineState,
  fn: (a: AssistantTurn) => AssistantTurn
): Partial<ChatTimelineState> {
  let idx = -1;
  for (let i = state.turns.length - 1; i >= 0; i--) {
    if (state.turns[i]!.kind === 'assistant') {
      idx = i;
      break;
    }
  }
  if (idx < 0) return {};
  const last = state.turns[idx]!;
  if (last.kind !== 'assistant') return {};
  // One shallow copy + in-place tail replace (was slice + spread = two
  // allocations per delta). Only the final turn changes during streaming.
  const next = state.turns.slice();
  next[idx] = { kind: 'assistant', turn: fn(last.turn) };
  return { turns: next };
}

/**
 * Settle any call the turn left in flight.
 *
 * A tool call that was STARTED but never executed keeps `pending` forever, and
 * the transcript draws it as work still happening: a spinner that never stops,
 * on a row whose file was in fact written by a later, successful call (user
 * screenshot 2026-09-14 — the same sentence twice, one spinning, one with
 * `+17`). It happens whenever a stream is cut mid-call and the recovery
 * re-issues it: the first `tool-use-start` has no execution behind it and
 * never will.
 *
 * A turn that has ended cannot have a running tool. Failed is the honest
 * reading — the call never ran — and it is what the row already knows how to
 * draw.
 */
function settleOrphanCalls(state: ChatTimelineState): Record<string, ToolCallView> | null {
  let idx = -1;
  for (let i = state.turns.length - 1; i >= 0; i--) {
    if (state.turns[i]!.kind === 'assistant') { idx = i; break; }
  }
  const last = idx < 0 ? null : state.turns[idx]!;
  if (!last || last.kind !== 'assistant') return null;

  let next: Record<string, ToolCallView> | null = null;
  for (const id of last.turn.toolCallIds) {
    const call = state.toolCalls[id];
    if (!call || (call.status !== 'pending' && call.status !== 'running')) continue;
    next ??= { ...state.toolCalls };
    next[id] = {
      ...call,
      status: 'error',
      isError: true,
      result: call.result ?? 'The turn ended before this call ran.',
    };
  }
  return next;
}

export function reduceChatEvent(state: ChatTimelineState, event: AgentEvent): Partial<ChatTimelineState> {
  switch (event.type) {
    case 'turn-started': {
      // A run that stopped to ask continues when the answer comes: the
      // same turn reopens, its clock resumes where it paused, and the
      // question and answer stay in the flow of steps. A fresh "Worked
      // for" under the old one broke one run in two (screenshot 2026-09-06).
      const last = state.turns[state.turns.length - 1];
      if (last && last.kind === 'assistant' && !last.turn.streaming) {
        const askId = last.turn.toolCallIds[last.turn.toolCallIds.length - 1];
        if (askId && state.toolCalls[askId]?.name === 'ask_followup_question') {
          return mutateLastAssistant(state, (a) => {
            const now = Date.now();
            const paused = a.endedAt ? now - a.endedAt : 0;
            return {
              ...a,
              streaming: true,
              startedAt: (a.startedAt ?? now) + paused,
              endedAt: undefined,
              stopReason: undefined,
            };
          });
        }
      }
      return openAssistantTurn(state);
    }

    case 'message-start': {
      const last = state.turns[state.turns.length - 1];
      if (last && last.kind === 'assistant' && last.turn.streaming) return {};
      return openAssistantTurn(state);
    }

    case 'text-delta':
      return mutateLastAssistant(state, (a) => ({
        ...a,
        text: a.text + event.text,
        body: pushTextBlock(closeThinkingBlock(a.body), event.text, state.toolCalls),
        thinkingEndedAt:
          a.thinkingStartedAt && !a.thinkingEndedAt ? Date.now() : a.thinkingEndedAt,
      }));

    // Post-stream repair from the agent: a weak model leaked its
    // attempt_completion call as literal JSON in the text channel; the agent
    // stripped it from history and tells us to fix the already-streamed
    // transcript the same way. Exact-suffix match keeps this a no-op if the
    // renderer's accumulated text ever diverges from the agent's.
    case 'text-replace-tail':
      return mutateLastAssistant(state, (a) => {
        if (!event.find || !a.text.endsWith(event.find)) return a;
        const text = a.text.slice(0, a.text.length - event.find.length) + event.replace;
        const body = a.body.slice();
        const last = body[body.length - 1];
        if (last && last.kind === 'text' && last.text.endsWith(event.find)) {
          const repaired = last.text.slice(0, last.text.length - event.find.length) + event.replace;
          if (repaired) body[body.length - 1] = { kind: 'text', text: repaired };
          else body.pop();
        }
        return { ...a, text, body };
      });

    case 'thinking-delta':
      return mutateLastAssistant(state, (a) => ({
        ...a,
        // `thinking` stays as the turn's running total — the subagent row and
        // persistence still read it. The BODY is what the timeline renders,
        // and it is the only one that knows the order.
        thinking: a.thinking + event.text,
        body: pushThinkingBlock(a.body, event.text),
        thinkingStartedAt: shouldStartThinkingTimer(a) ? Date.now() : a.thinkingStartedAt,
      }));

    case 'tool-use-start': {
      const tool: ToolCallView = {
        id: event.id,
        name: event.name,
        partialJson: '',
        status: 'pending',
        createdAt: Date.now(),
      };
      return {
        toolCalls: { ...state.toolCalls, [event.id]: tool },
        ...mutateLastAssistant(state, (a) => ({
          ...a,
          toolCallIds: [...a.toolCallIds, event.id],
          body: pushToolBlock(closeThinkingBlock(a.body), event.id),
          thinkingEndedAt:
            a.thinkingStartedAt && !a.thinkingEndedAt ? Date.now() : a.thinkingEndedAt,
        })),
      };
    }

    case 'tool-input-delta': {
      const existing = state.toolCalls[event.id];
      if (!existing) return {};
      return {
        toolCalls: {
          ...state.toolCalls,
          [event.id]: { ...existing, partialJson: existing.partialJson + event.partialJson },
        },
      };
    }

    case 'tool-use-stop': {
      const existing = state.toolCalls[event.id];
      if (!existing) return {};
      return {
        toolCalls: { ...state.toolCalls, [event.id]: { ...existing, finalInput: event.finalInput } },
      };
    }

    case 'tool-execute-start': {
      const existing = state.toolCalls[event.id];
      if (!existing) return {};
      return { toolCalls: { ...state.toolCalls, [event.id]: { ...existing, status: 'running' } } };
    }

    case 'tool-output-chunk': {
      const existing = state.toolCalls[event.id];
      if (!existing) return {};
      const merged = (existing.liveOutput ?? '') + event.chunk;
      // Keep only the trailing window — a runaway build can spew megabytes;
      // the card only ever shows the tail anyway.
      const liveOutput =
        merged.length > LIVE_OUTPUT_CAP ? merged.slice(-LIVE_OUTPUT_CAP) : merged;
      return {
        toolCalls: { ...state.toolCalls, [event.id]: { ...existing, liveOutput } },
      };
    }

    case 'tool-execute-end': {
      const existing = state.toolCalls[event.id];
      if (!existing) return {};
      return {
        toolCalls: {
          ...state.toolCalls,
          [event.id]: {
            ...existing,
            status: event.isError ? 'error' : 'success',
            result: event.result,
            isError: event.isError,
            ...(event.display ? { display: event.display } : {}),
          },
        },
      };
    }

    case 'turn-end': {
      const finalising = event.final ?? true;
      // Only a FINAL turn-end settles orphans: an intermediate one is emitted
      // before that iteration's tools have run, and every one of them is
      // legitimately pending at that moment.
      const swept = finalising ? settleOrphanCalls(state) : null;
      return {
        ...(swept ? { toolCalls: swept } : {}),
        ...mutateLastAssistant(state, (a) => ({
        ...a,
        body: closeThinkingBlock(a.body),
        // Intermediate turn-ends (more tool iterations coming) keep the turn
        // OPEN so the whole agent run renders as one grouped activity block;
        // only a final turn-end (no further iteration) finalises it. Legacy
        // events without `final` default to finalising.
        streaming: !finalising,
        stopReason: event.stopReason,
        ...(finalising && !a.endedAt ? { endedAt: Date.now() } : {}),
        thinkingEndedAt:
          a.thinkingStartedAt && !a.thinkingEndedAt ? Date.now() : a.thinkingEndedAt,
        })),
      };
    }

    // error and aborted close the turn in place of turn-end, which the agent
    // does not emit on those paths — so they carry endedAt themselves, or the
    // header would read "Worked" with no duration after a failed turn.
    case 'error': {
      const swept = settleOrphanCalls(state);
      return {
        ...(swept ? { toolCalls: swept } : {}),
        ...mutateLastAssistant(state, (a) => ({
        ...a,
        body: closeThinkingBlock(a.body),
        streaming: false,
        ...(a.endedAt ? {} : { endedAt: Date.now() }),
        error: event.message || 'The model returned an error.',
        ...(event.errorKind ? { errorKind: event.errorKind, errorProvider: event.provider } : {}),
        thinkingEndedAt:
          a.thinkingStartedAt && !a.thinkingEndedAt ? Date.now() : a.thinkingEndedAt,
        })),
      };
    }

    case 'aborted': {
      const swept = settleOrphanCalls(state);
      return {
        ...(swept ? { toolCalls: swept } : {}),
        ...mutateLastAssistant(state, (a) => ({
        ...a,
        body: closeThinkingBlock(a.body),
        streaming: false,
        ...(a.endedAt ? {} : { endedAt: Date.now() }),
        aborted: true,
        thinkingEndedAt:
          a.thinkingStartedAt && !a.thinkingEndedAt ? Date.now() : a.thinkingEndedAt,
        })),
      };
    }

    // Mid-run steering injected between agent iterations: close the streaming
    // assistant turn where it stands, drop the user bubble in at its true
    // position, and open a fresh assistant turn so the continuing stream flows
    // BELOW the injected message instead of mutating text above it.
    case 'user-injected': {
      const closed = mutateLastAssistant(state, (a) => ({
        ...a,
        streaming: false,
        thinkingEndedAt:
          a.thinkingStartedAt && !a.thinkingEndedAt ? Date.now() : a.thinkingEndedAt,
      }));
      const turns = (closed.turns ?? state.turns).slice();
      turns.push({
        kind: 'user',
        turn: {
          id: `u-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
          text: event.text,
          ts: Date.now(),
        },
      });
      return openAssistantTurn({ ...state, turns });
    }

    // The run switched to the fallback provider and is re-streaming the same
    // turn — pin the notice on the open assistant turn so the switch is
    // visible exactly where it happened.
    case 'failover':
      return mutateLastAssistant(state, (a) => ({
        ...a,
        failover: { providerName: event.providerName, model: event.model },
      }));

    // Pinned on the turn it happened in, like a failover: the auto-compaction
    // result used to reach only the Context Inspector, so a model that
    // suddenly re-read a file it had just read looked like it was forgetting.
    case 'context-compacted': {
      const { type: _type, ...compacted } = event;
      return mutateLastAssistant(state, (a) => ({ ...a, compacted }));
    }

    default: {
      /**
       * `token-usage` is the one event this reducer has no state for, and it
       * is deliberate: the per-turn cost pill it was emitted for was never
       * built. It is NOT dead — `vellum task --json` streams AgentEvents as
       * NDJSON, so a script outside this repo consumes it.
       *
       * Named rather than implied, because a bare `default` is how the CLI's
       * own switch lost `failover` and `user-injected`. In `default`
       * TypeScript has narrowed `event` to exactly what no `case` matched,
       * so a new member that nobody reduced fails here by name.
       */
      const noStateForThis: 'token-usage' = event.type;
      void noStateForThis;
      return {};
    }
  }
}
