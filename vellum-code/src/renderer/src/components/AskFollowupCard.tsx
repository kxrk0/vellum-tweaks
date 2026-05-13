import { HelpCircle, ArrowRight } from 'lucide-react';
import { useChat } from '@/stores/chat';
import { host } from '@/lib/host';
import type { ToolCallView } from '@/stores/chat';

/**
 * Specialised render for the `ask_followup_question` tool. Replaces the
 * generic ToolCallCard layout with a question-card UI:
 *
 *   - Question text rendered prominently (15px, primary).
 *   - Suggestion chips inline below; clicking a chip sends it as the next
 *     user message immediately.
 *   - "Type your own answer" hint pointing to ChatInput.
 *
 * The agent loop pauses after this tool fires, so any click here resumes
 * the loop with the user's chosen answer in the next turn.
 */

interface Props {
  tool: ToolCallView;
}

export function AskFollowupCard({ tool }: Props) {
  // Pull params from finalInput when the tool stopped streaming, partialJson
  // when it's still arriving. Both shapes hand us the same { question,
  // suggestions } payload.
  const params = (tool.finalInput ?? {}) as {
    question?: string;
    suggestions?: string[];
  };
  const question = params.question?.trim() ?? '';
  const suggestions = Array.isArray(params.suggestions)
    ? params.suggestions.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
    : [];

  const setDraft = useChat((s) => s.setDraft);

  const sendNow = (text: string): void => {
    host.send({ type: 'send-message', text });
  };

  const fillDraft = (text: string): void => {
    setDraft(text);
    // Nudge focus to ChatInput textarea — the chat input mounts a textarea
    // with role="textbox"; querying by that is more robust than tagName
    // since the textarea's class names change with redesigns.
    const el = document.querySelector<HTMLTextAreaElement>(
      'textarea[placeholder^="Ask anything"]'
    );
    el?.focus();
    if (el) {
      const len = el.value.length;
      el.setSelectionRange(len, len);
    }
  };

  // While streaming, the tool's question / suggestions may not have
  // arrived in full yet. Show what we have so far in a softer state.
  const streaming = !tool.finalInput;

  return (
    <div className="vlm-surface-card overflow-hidden animate-rise">
      <div className="flex items-start gap-2.5 px-3 py-2.5">
        <HelpCircle
          size={14}
          strokeWidth={1.75}
          className="mt-0.5 shrink-0 text-text-secondary"
        />
        <div className="min-w-0 flex-1">
          <div className="vlm-mono-caps mb-1 text-[9.5px] tracking-[0.14em] text-text-tertiary">
            {streaming ? 'Asking…' : 'Question'}
          </div>
          <p className="text-[13px] leading-[1.5] text-text-primary">
            {question || (streaming ? '…' : '(no question)')}
          </p>

          {suggestions.length > 0 && (
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {suggestions.map((s, i) => (
                <button
                  key={`${i}-${s}`}
                  type="button"
                  onClick={() => sendNow(s)}
                  className={[
                    'group inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11.5px] transition-colors',
                    'border-border-faint bg-bg-elevated text-text-secondary',
                    'hover:border-border-strong hover:text-text-primary'
                  ].join(' ')}
                  title="Send this answer"
                >
                  {s}
                  <ArrowRight
                    size={10}
                    className="opacity-0 transition-opacity group-hover:opacity-100"
                  />
                </button>
              ))}
              {/* Secondary chip — pre-fill the chat input rather than send,
                  letting the user edit before sending. */}
              {!streaming && (
                <button
                  type="button"
                  onClick={() =>
                    fillDraft(suggestions[0] ?? '')
                  }
                  className="inline-flex items-center rounded-md px-2 py-1 text-[11px] text-text-muted transition-colors hover:text-text-secondary"
                  title="Edit before sending"
                >
                  Edit one
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
