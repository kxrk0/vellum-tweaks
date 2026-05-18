import { useState } from 'react';
import { Check, Terminal, Copy } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { PluggableList } from 'unified';
import type { ToolCallView } from '@/stores/chat';
import { toast } from '@/lib/toast';
import { MarkdownCodeBlock } from './chat/MarkdownCodeBlock';

/**
 * `attempt_completion` final-summary card. Replaces the generic
 * ToolCallCard for the agent's "I'm done" signal. The result body
 * runs through the same markdown pipeline as the assistant message
 * itself — bold, lists, inline code, and fenced blocks all render
 * naturally rather than showing literal `**` / backticks.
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
} as const;

export function AttemptCompletionCard({ tool }: Props) {
  const params = (tool.finalInput ?? {}) as {
    result?: string;
    command_to_run?: string;
  };
  const result = params.result?.trim() ?? '';
  const cmd = params.command_to_run?.trim() ?? '';

  const [copied, setCopied] = useState(false);
  const [cmdCopied, setCmdCopied] = useState(false);

  const copyCmd = (): void => {
    if (!cmd) return;
    void navigator.clipboard.writeText(cmd).then(() => {
      setCmdCopied(true);
      toast.success('Command copied — paste in your shell to run.');
      setTimeout(() => setCmdCopied(false), 1600);
    });
  };

  const copyResult = (): void => {
    void navigator.clipboard.writeText(result);
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };

  const streaming = !tool.finalInput;

  return (
    <div className="vlm-task-complete group animate-rise">
      <div className="vlm-task-complete-header">
        <span className="vlm-task-complete-badge" aria-hidden>
          <Check className="h-2.5 w-2.5" strokeWidth={2.75} />
        </span>
        <span className="vlm-task-complete-title">
          {streaming ? 'Wrapping up…' : 'Task complete'}
        </span>
        <button
          type="button"
          onClick={copyResult}
          className="vlm-task-complete-copy"
          aria-label="Copy summary"
          title="Copy summary"
        >
          {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
        </button>
      </div>

      <div className="vlm-task-complete-body vlm-md-root">
        {result ? (
          <ReactMarkdown remarkPlugins={REMARK_PLUGINS} components={TASK_MARKDOWN}>
            {result}
          </ReactMarkdown>
        ) : (
          <p className="vlm-md-p">{streaming ? '…' : '(no summary)'}</p>
        )}

        {cmd && (
          <div className="vlm-task-complete-cmd">
            <Terminal size={12} className="shrink-0 text-text-muted" strokeWidth={1.75} />
            <code className="vlm-task-complete-cmd-text">{cmd}</code>
            <button
              type="button"
              onClick={copyCmd}
              className="vlm-task-complete-cmd-run"
              title="Copy command to clipboard"
              aria-label={cmdCopied ? 'Command copied' : 'Copy command'}
            >
              {cmdCopied ? (
                <>
                  <Check className="h-3 w-3" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="h-3 w-3" />
                  Copy
                </>
              )}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
