import ReactMarkdown from 'react-markdown';
import { MessageCircleQuestion, X } from 'lucide-react';
import { useSideQuestion } from '@/stores/side-question';
import { useChatSessions } from '@/stores/chat-sessions';
import { ANSWER_MARKDOWN, REMARK_PLUGINS } from '../message/markdown-config';
import { useT } from '@/i18n';

/**
 * The answer to a `/btw`, docked on the composer's lid like the plan.
 *
 * Not in the timeline, on purpose: the timeline is the conversation the agent
 * carries, and a side question is the one thing that must stay out of it. So
 * it sits where the next message is typed, says in its footer that it was
 * asked on the side, and goes when it is closed or replaced. The one way into
 * the conversation is the reader's own: "Use in message" puts the answer in
 * the draft, where it is theirs to send or not.
 */
export function SideAnswerDock() {
  const tt = useT();
  const current = useSideQuestion((s) => s.current);
  const dismiss = useSideQuestion((s) => s.dismiss);
  const activeChatId = useChatSessions((s) => s.activeChatId);
  if (!current || current.chatId !== activeChatId) return null;

  const useInMessage = (): void => {
    if (current.status !== 'answered') return;
    window.dispatchEvent(new CustomEvent('vlm:fill-chat-input', { detail: { text: current.answer } }));
    dismiss();
  };

  return (
    <section className="vlm-aside" aria-label={tt('btw.aria')} aria-busy={current.status === 'asking'}>
      <div className="vlm-aside-head">
        <MessageCircleQuestion className="vlm-aside-mark" strokeWidth={1.75} aria-hidden />
        <span className="vlm-aside-q">{current.question}</span>
        <button type="button" className="vlm-aside-close" onClick={dismiss} aria-label={tt('common.close')}>
          <X size={13} strokeWidth={2} aria-hidden />
        </button>
      </div>
      <div className="vlm-aside-body" aria-live="polite">
        {current.status === 'asking' && <p className="vlm-aside-wait">{tt('btw.asking')}</p>}
        {current.status === 'failed' && <p className="vlm-aside-error">{current.reason}</p>}
        {current.status === 'answered' && (
          <div className="vlm-aside-answer">
            <ReactMarkdown remarkPlugins={REMARK_PLUGINS} components={ANSWER_MARKDOWN}>
              {current.answer}
            </ReactMarkdown>
          </div>
        )}
      </div>
      {current.status === 'answered' && (
        <div className="vlm-aside-foot">
          <span className="vlm-aside-note">{tt('btw.note', { provider: current.provider, model: current.model })}</span>
          <button type="button" className="vlm-aside-use" onClick={useInMessage}>
            {tt('btw.useInMessage')}
          </button>
        </div>
      )}
    </section>
  );
}
