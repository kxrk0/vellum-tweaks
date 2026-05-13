import { memo, useCallback, useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { useChat } from '@/stores/chat';
import { host } from '@/lib/host';

/**
 * ConversationStatusBar — sticky 24px bar above the virtualised list.
 *
 * State machine:
 *   busy=false + no streaming turn                   → "idle"   (hidden)
 *   busy=true  + no text, no thinking, no tools      → "thinking"
 *   busy=true  + thinking streaming, no text         → "thinking"
 *   busy=true  + text streaming                      → "writing"
 *   busy=true  + a tool in "running" state           → "calling <tool>"
 *   latest turn ended with ask_followup_question     → "waiting"
 *   latest turn ended with attempt_completion        → "done" (1.5s flash)
 *
 * Token tally: if tokenUsage is available we show input+output for this turn.
 */

type BarState =
  | 'idle'
  | 'thinking'
  | 'writing'
  | { kind: 'calling'; toolName: string }
  | 'waiting'
  | 'done';

function useBarState(): BarState {
  const busy = useChat((s) => s.busy);
  const turns = useChat((s) => s.turns);
  const toolCalls = useChat((s) => s.toolCalls);

  // Derive from the last assistant turn only.
  const lastTurn = turns.length > 0 ? turns[turns.length - 1] : null;
  const lastAssistant = lastTurn?.kind === 'assistant' ? lastTurn.turn : null;

  if (!busy && !lastAssistant?.streaming) {
    if (!lastAssistant) return 'idle';
    // Check if last turn ended on ask_followup_question
    const lastToolId = lastAssistant.toolCallIds[lastAssistant.toolCallIds.length - 1];
    if (lastToolId) {
      const tool = toolCalls[lastToolId];
      if (tool?.name === 'ask_followup_question') return 'waiting';
      if (tool?.name === 'attempt_completion') return 'done';
    }
    return 'idle';
  }

  if (!lastAssistant?.streaming) return 'idle';

  // Check for a running tool
  for (const toolId of lastAssistant.toolCallIds) {
    const tool = toolCalls[toolId];
    if (tool?.status === 'running') {
      return { kind: 'calling', toolName: tool.name };
    }
  }

  // Thinking active
  if (lastAssistant.thinkingStartedAt && !lastAssistant.thinkingEndedAt) {
    return 'thinking';
  }

  // Text streaming
  if (lastAssistant.text) return 'writing';

  // No content yet — model hasn't produced anything
  if (!lastAssistant.text && !lastAssistant.thinking && lastAssistant.toolCallIds.length === 0) {
    return 'thinking';
  }

  return 'writing';
}

function useTokenTally(): string | null {
  const tokenUsage = useChat((s) => s.tokenUsage);
  if (!tokenUsage) return null;
  const total = tokenUsage.current;
  if (!total) return null;
  if (total >= 1000) return `${(total / 1000).toFixed(1)}k tok`;
  return `${total} tok`;
}

function stateLabel(state: BarState): string {
  if (state === 'idle') return 'Idle';
  if (state === 'thinking') return 'Thinking';
  if (state === 'writing') return 'Writing';
  if (state === 'waiting') return 'Waiting for you';
  if (state === 'done') return 'Done';
  if (typeof state === 'object' && state.kind === 'calling') return `Calling ${state.toolName}`;
  return '';
}

function ConversationStatusBarInner() {
  const barState = useBarState();
  const tokenTally = useTokenTally();
  const busy = useChat((s) => s.busy);

  // "Done" flashes for 1.5s then returns to idle.
  const [showDone, setShowDone] = useState(false);
  useEffect(() => {
    if (barState === 'done') {
      setShowDone(true);
      const t = setTimeout(() => setShowDone(false), 1500);
      return () => clearTimeout(t);
    }
    return undefined;
  }, [barState]);

  const handleAbort = useCallback(() => {
    host.send({ type: 'abort' });
  }, []);

  const visible = barState !== 'idle' || showDone;
  if (!visible) return null;

  const displayState = showDone && barState === 'idle' ? 'done' : barState;
  const label = stateLabel(displayState);
  const isPulsing =
    displayState === 'thinking' ||
    displayState === 'writing' ||
    (typeof displayState === 'object' && displayState.kind === 'calling');

  return (
    <div
      role="status"
      aria-live="polite"
      aria-atomic="true"
      className="vlm-chat-status-bar"
    >
      {/* Breathing dot */}
      <span
        aria-hidden
        className={`vlm-chat-status-dot ${isPulsing ? 'is-pulsing' : ''} ${displayState === 'done' ? 'is-done' : ''} ${displayState === 'waiting' ? 'is-waiting' : ''}`}
      />

      {/* State label */}
      <span className="vlm-chat-status-label">
        {label}
      </span>

      {/* Right side */}
      <span className="vlm-chat-status-right">
        {tokenTally && (
          <span className="vlm-chat-status-tokens">{tokenTally}</span>
        )}
        {busy && (
          <button
            type="button"
            onClick={handleAbort}
            className="vlm-chat-status-cancel"
            aria-label="Cancel current request"
            title="Cancel"
          >
            <X className="h-2.5 w-2.5" />
            Cancel
          </button>
        )}
      </span>
    </div>
  );
}

export const ConversationStatusBar = memo(ConversationStatusBarInner);
