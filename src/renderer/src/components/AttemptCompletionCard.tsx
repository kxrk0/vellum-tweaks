import remarkGfm from 'remark-gfm';
import type { PluggableList } from 'unified';
import type { ToolCallView } from '@/stores/chat';
import { MarkdownCodeBlock } from './chat/MarkdownCodeBlock';
import { partialStringField } from '@/lib/partial-json';
import { useStreamedMarkdown, StreamedBody } from './message/streamed-markdown';
import { useT } from '@/i18n';

/**
 * The agent's closing summary — `attempt_completion`.
 *
 * This used to be a bordered card with a TASK COMPLETE badge, a copy button,
 * and a run/copy pair for the suggested command. All of that gave the turn's
 * ANSWER a second identity: the conversation ended in a panel that looked
 * like it came from somewhere else, with three controls competing for a reply
 * the user only wanted to read.
 *
 * It is the answer, so it reads like one — the same markdown pipeline as any
 * assistant message, and nothing around it. That the work finished is shown
 * where the work was tracked: the plan row turns to a check.
 */

interface Props {
  tool: ToolCallView;
}

const REMARK_PLUGINS: PluggableList = [remarkGfm];

const TASK_MARKDOWN = {
  code({ children, className }: { children?: React.ReactNode; className?: string }) {
    const isInline = !className;
    if (isInline) return <code className="vlm-md-inline-code">{children}</code>;
    const lang = className?.replace(/^language-/, '');
    const codeText = Array.isArray(children)
      ? children.map((c) => (typeof c === 'string' ? c : '')).join('')
      : typeof children === 'string'
        ? children
        : '';
    return <MarkdownCodeBlock code={codeText.replace(/\n$/, '')} lang={lang} />;
  },
  p({ children }: { children?: React.ReactNode }) {
    return <p className="vlm-md-p">{children}</p>;
  },
  ul({ children }: { children?: React.ReactNode }) {
    return <ul className="vlm-md-ul">{children}</ul>;
  },
  ol({ children }: { children?: React.ReactNode }) {
    return <ol className="vlm-md-ol">{children}</ol>;
  },
  li({ children }: { children?: React.ReactNode }) {
    return <li className="vlm-md-li">{children}</li>;
  },
  strong({ children }: { children?: React.ReactNode }) {
    return <strong className="vlm-md-strong">{children}</strong>;
  },
  a({ children, href }: { children?: React.ReactNode; href?: string }) {
    return (
      <a href={href} className="vlm-md-link" target="_blank" rel="noreferrer">
        {children}
      </a>
    );
  },
  table({ children }: { children?: React.ReactNode }) {
    return (
      <div className="vlm-md-table-wrap">
        <table className="vlm-md-table">{children}</table>
      </div>
    );
  },
  th({ children, style }: { children?: React.ReactNode; style?: React.CSSProperties }) {
    return <th className="vlm-md-th" style={style}>{children}</th>;
  },
  td({ children, style }: { children?: React.ReactNode; style?: React.CSSProperties }) {
    return <td className="vlm-md-td" style={style}>{children}</td>;
  },
} as const;

export function AttemptCompletionCard({ tool }: Props) {
  const tt = useT();
  const params = (tool.finalInput ?? {}) as { result?: string; command_to_run?: string };
  const cmd = params.command_to_run?.trim() ?? '';
  const streaming = !tool.finalInput;
  // The turn's answer lives in this tool's `result` argument, and arguments
  // arrive as partial JSON. Read from the final parse only once it exists;
  // until then take what has arrived, or the most-read part of the turn would
  // be the one part that never streams — it sat on an ellipsis and then
  // appeared whole.
  const result = streaming
    ? (partialStringField(tool.partialJson ?? '', 'result') ?? '').trimStart()
    : (params.result?.trim() ?? '');
  // Same pipeline the assistant's narration uses — smooth reveal, escape
  // cleanup, stable/tail memoization. This card used to feed raw chunks
  // straight to ReactMarkdown, so the turn's answer lurched in slabs while
  // everything above it flowed.
  const split = useStreamedMarkdown(result, streaming);

  return (
    <div className="vlm-md-root">
      {result ? (
        <StreamedBody
          split={split}
          components={TASK_MARKDOWN}
          plugins={REMARK_PLUGINS}
          caret={streaming}
        />
      ) : (
        <p className="vlm-md-p">{streaming ? '' : tt('done.noSummary')}</p>
      )}
      {/* The suggested follow-up, as text. It used to carry Run and Copy
          buttons; the terminal is one panel away and the user can select the
          line, so the controls were spending attention to save a keystroke. */}
      {cmd && (
        <p className="vlm-md-p">
          <code className="vlm-md-inline-code">{cmd}</code>
        </p>
      )}
    </div>
  );
}
