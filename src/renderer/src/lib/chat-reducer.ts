/**
 * Chat-timeline reducer — turns an AgentEvent stream into `{ turns, toolCalls }`.
 *
 * Extracted from the main chat store so it can also drive subagent transcripts
 * (each subagent gets its own `{ turns, toolCalls }` rebuilt from its forwarded
 * events). `useChat` keeps the rest of the chat state; this only owns the
 * conversation timeline.
 */

import type { AgentEvent } from './types';
import type { Turn, AssistantTurn, ToolCallView } from '../stores/chat';

export interface ChatTimelineState {
  turns: Turn[];
  toolCalls: Record<string, ToolCallView>;
}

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

function openAssistantTurn(state: ChatTimelineState): Partial<ChatTimelineState> {
  const assistant: AssistantTurn = {
    id: `a-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    thinking: '',
    text: '',
    toolCallIds: [],
    streaming: true,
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
        thinkingEndedAt:
          a.thinkingStartedAt && !a.thinkingEndedAt ? Date.now() : a.thinkingEndedAt,
      }));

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
          },
        },
      };
    }

    case 'turn-end':
      return mutateLastAssistant(state, (a) => ({
        ...a,
        streaming: false,
        stopReason: event.stopReason,
        thinkingEndedAt:
          a.thinkingStartedAt && !a.thinkingEndedAt ? Date.now() : a.thinkingEndedAt,
      }));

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

    default:
      return {};
  }
}
