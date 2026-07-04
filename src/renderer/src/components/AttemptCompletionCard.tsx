import { useState } from 'react';
import { Check, Terminal, Copy, Play, Loader2 } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { PluggableList } from 'unified';
import type { ToolCallView } from '@/stores/chat';
import { toast } from '@/lib/toast';
import { MarkdownCodeBlock } from './chat/MarkdownCodeBlock';
import { t, useT } from '@/i18n';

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
  const params = (tool.finalInput ?? {}) as {
    result?: string;
    command_to_run?: string;
  };
  const result = params.result?.trim() ?? '';
  const cmd = params.command_to_run?.trim() ?? '';

  const [copied, setCopied] = useState(false);
  const [cmdCopied, setCmdCopied] = useState(false);
  const [running, setRunning] = useState(false);
  const [runOut, setRunOut] = useState<{ output: string; code: number | null } | null>(null);

  // One-click run the agent's suggested follow-up command (build/test/serve)
  // in an ephemeral terminal session and show the output inline — so the user
  // acts on the completion without copy-pasting into a shell.
  const runCmd = async (): Promise<void> => {
    if (!cmd || running) return;
    setRunning(true);
    try {
      const res = await window.api.terminal.run(cmd);
      setRunOut({ output: res.output, code: res.code });
    } catch (err) {
      setRunOut({ output: err instanceof Error ? err.message : String(err), code: null });
    } finally {
      setRunning(false);
    }
  };

  const copyCmd = (): void => {
    if (!cmd) return;
    void navigator.clipboard.writeText(cmd).then(() => {
      setCmdCopied(true);
      toast.success(t('done.cmdCopied'));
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
    <div className="vlm-task-complete group">
      <div className="vlm-task-complete-header">
        <span className="vlm-task-complete-badge" aria-hidden>
          <Check className="h-2.5 w-2.5" strokeWidth={2.75} />
        </span>
        <span className="vlm-task-complete-title">
          {streaming ? tt('done.wrapping') : tt('done.title')}
        </span>
        <button
          type="button"
          onClick={copyResult}
          className="vlm-task-complete-copy"
          aria-label={tt('done.copySummary')}
          title={tt('done.copySummary')}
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
          <p className="vlm-md-p">{streaming ? '…' : tt('done.noSummary')}</p>
        )}

        {cmd && (
          <div className="vlm-task-complete-cmd">
            <Terminal size={12} className="shrink-0 text-text-muted" strokeWidth={1.75} />
            <code className="vlm-task-complete-cmd-text">{cmd}</code>
            <button
              type="button"
              onClick={() => void runCmd()}
              disabled={running}
              className="vlm-task-complete-cmd-run"
              title={tt('done.runCmd')}
              aria-label={tt('done.runCmd')}
            >
              {running ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Play className="h-3 w-3" />
              )}
              {tt('done.run')}
            </button>
            <button
              type="button"
              onClick={copyCmd}
              className="vlm-task-complete-cmd-run vlm-task-complete-cmd-ghost"
              title={tt('done.copyCmd')}
              aria-label={cmdCopied ? tt('common.copied') : tt('done.copyCmd')}
            >
              {cmdCopied ? (
                <>
                  <Check className="h-3 w-3" />
                  {tt('common.copied')}
                </>
              ) : (
                <>
                  <Copy className="h-3 w-3" />
                  {tt('card.copy')}
                </>
              )}
            </button>
          </div>
        )}

        {runOut && (
          <div className="vlm-tool-rerun-output mt-2">
            <div className="vlm-tool-rerun-output-header">
              {tt('done.outputExit', { code: runOut.code ?? '?' })}
            </div>
            <pre className="vlm-tool-rerun-output-body">{runOut.output || tt('card.noOutput')}</pre>
          </div>
        )}
      </div>
    </div>
  );
}
