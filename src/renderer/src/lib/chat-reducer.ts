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

// Append a text delta to the ordered body, coalescing into the trailing text
// run so a paragraph streamed across many deltas stays one block.
function pushTextBlock(body: TurnBlock[], text: string): TurnBlock[] {
  const last = body[body.length - 1];
  if (last && last.kind === 'text') {
    return [...body.slice(0, -1), { kind: 'text', text: last.text + text }];
  }
  return [...body, { kind: 'text', text }];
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
  return { turns: [...state.turns, { kind: 'assistant', turn: assistant }] };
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

export function reduceChatEvent(state: ChatTimelineState, event: AgentEvent): Partial<ChatTimelineState> {
  switch (event.type) {
    case 'turn-started':
      return openAssistantTurn(state);

    case 'message-start': {
      const last = state.turns[state.turns.length - 1];
      if (last && last.kind === 'assistant' && last.turn.streaming) return {};
      return openAssistantTurn(state);
    }

    case 'text-delta':
      return mutateLastAssistant(state, (a) => ({
        ...a,
        text: a.text + event.text,
        body: pushTextBlock(a.body, event.text),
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
        thinking: a.thinking + event.text,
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
          body: pushToolBlock(a.body, event.id),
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
      return mutateLastAssistant(state, (a) => ({
        ...a,
        // Intermediate turn-ends (more tool iterations coming) keep the turn
        // OPEN so the whole agent run renders as one grouped activity block;
        // only a final turn-end (no further iteration) finalises it. Legacy
        // events without `final` default to finalising.
        streaming: !finalising,
        stopReason: event.stopReason,
        ...(finalising && !a.endedAt ? { endedAt: Date.now() } : {}),
        thinkingEndedAt:
          a.thinkingStartedAt && !a.thinkingEndedAt ? Date.now() : a.thinkingEndedAt,
      }));
    }

    case 'error':
      return mutateLastAssistant(state, (a) => ({
        ...a,
        streaming: false,
        error: event.message || 'The model returned an error.',
        thinkingEndedAt:
          a.thinkingStartedAt && !a.thinkingEndedAt ? Date.now() : a.thinkingEndedAt,
      }));

    case 'aborted':
      return mutateLastAssistant(state, (a) => ({
        ...a,
        streaming: false,
        aborted: true,
        thinkingEndedAt:
          a.thinkingStartedAt && !a.thinkingEndedAt ? Date.now() : a.thinkingEndedAt,
      }));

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
          // Harness-authored (auto-verify fix-it, truncation continue) —
          // rendered as a system note, never as the user's own bubble.
          ...(event.auto ? { injected: true } : {}),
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

    // Auto-verify outcome — later rounds replace earlier ones so the chips
    // reflect the FINAL state after any fix-it loop.
    case 'verify-results':
      return mutateLastAssistant(state, (a) => ({
        ...a,
        verify: event.results,
      }));

    case 'self-review':
      return mutateLastAssistant(state, (a) => ({
        ...a,
        selfReview: event.result,
      }));

    default:
      return {};
  }
}
