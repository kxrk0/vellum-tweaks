import { useCallback, useEffect, useRef, useState } from 'react';
import { Sparkles, ArrowRight, X, Loader2, Wand2, AlertOctagon, Copy, Check } from 'lucide-react';
import { useTerminal } from '@/stores/terminal';

/** Strip ANSI escape codes from terminal output. The model gets cleaner
 *  text and uses fewer tokens. The regex covers CSI sequences (`ESC [ … m`),
 *  OSC (`ESC ] … BEL`), and a handful of other CSI variants. Good enough
 *  for shell error messages, which is all we feed it. */
function stripAnsi(s: string): string {
  // eslint-disable-next-line no-control-regex
  return s.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '')
    // eslint-disable-next-line no-control-regex
    .replace(/\x1b\][^\x07]*\x07/g, '')
    // eslint-disable-next-line no-control-regex
    .replace(/\x1b[()][AB012]/g, '');
}

/** Pull the trailing N lines from a chunk of terminal output. */
function tailLines(text: string, n: number): string {
  const lines = text.split(/\r?\n/);
  return lines.slice(-n).join('\n');
}

/**
 * Cursor-style AI bar mounted at the top of the terminal pane. The user
 * types a natural-language request ("compress this folder", "find files
 * larger than 1MB"), the fast model suggests ONE shell command, and the
 * user can Run it (sends to the active terminal session) or edit before
 * running.
 *
 * Triggered by Ctrl/Cmd+K when the terminal pane is focused, or by
 * clicking the sparkle icon. Collapses by default to save vertical
 * real-estate; expands inline.
 */

interface Props {
  /** Active terminal session id — null when no terminal is open. */
  activeSessionId: string | null;
  /** Last 5–10 commands the user ran in this session. Optional. */
  recentCommands?: string[];
  /** Working directory hint to surface to the model. */
  cwd?: string;
}

export function TerminalAIBar({ activeSessionId, recentCommands, cwd }: Props) {
  const [open, setOpen] = useState(false);
  const [prompt, setPrompt] = useState('');
  const [suggestion, setSuggestion] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Explanation panel state — populated by the "Explain last error" action.
  // Lives independently of suggestion so users can keep one open while
  // querying the other.
  const [explanation, setExplanation] = useState<string | null>(null);
  const [explainLoading, setExplainLoading] = useState(false);
  const [copiedExplain, setCopiedExplain] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  // Pull the active session's output buffer for the Explain action. Cheap
  // selector — only re-renders when this exact entry changes.
  const outputBuffer = useTerminal((s) =>
    activeSessionId ? s.outputBuffers.get(activeSessionId) ?? '' : ''
  );

  // Focus input on open.
  useEffect(() => {
    if (open) {
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  // Reset everything on close.
  useEffect(() => {
    if (!open) {
      setPrompt('');
      setSuggestion(null);
      setError(null);
      setLoading(false);
    }
  }, [open]);

  const submit = useCallback(async () => {
    const trimmed = prompt.trim();
    if (!trimmed) return;
    setLoading(true);
    setError(null);
    setSuggestion(null);
    try {
      const res = await window.api.terminalAI.suggest(trimmed, {
        cwd,
        history: recentCommands,
      });
      if (res) {
        setSuggestion(res);
      } else {
        setError('No provider configured. Add an API key in Settings.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Suggestion failed.');
    } finally {
      setLoading(false);
    }
  }, [prompt, cwd, recentCommands]);

  const run = useCallback(() => {
    if (!suggestion || !activeSessionId) return;
    void window.api.terminal.write(activeSessionId, suggestion + '\n');
    setOpen(false);
  }, [suggestion, activeSessionId]);

  const editAndRun = useCallback(() => {
    if (!suggestion) return;
    setPrompt(suggestion);
    setSuggestion(null);
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [suggestion]);

  /** Capture the trailing output of the active terminal, strip ANSI codes,
   *  ship to the explainer model, and render the result inline. Last 80
   *  lines or 4 KB are usually enough to capture a stack trace + the
   *  command that produced it. */
  const explain = useCallback(async () => {
    if (!activeSessionId) {
      setError('Open a terminal first.');
      return;
    }
    const cleaned = stripAnsi(outputBuffer);
    const tail = tailLines(cleaned, 80).slice(-4000).trim();
    if (tail.length < 10) {
      setError('Terminal has no recent output to explain.');
      return;
    }
    setExplainLoading(true);
    setError(null);
    setExplanation(null);
    try {
      const res = await window.api.terminalAI.explain(tail, {
        cwd,
      });
      if (res) {
        setExplanation(res);
        setOpen(true); // Auto-expand the bar so the panel is visible.
      } else {
        setError('No provider configured. Add an API key in Settings.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Explain failed.');
    } finally {
      setExplainLoading(false);
    }
  }, [activeSessionId, outputBuffer, cwd]);

  const copyExplanation = useCallback(() => {
    if (!explanation) return;
    void navigator.clipboard.writeText(explanation);
    setCopiedExplain(true);
    setTimeout(() => setCopiedExplain(false), 1400);
  }, [explanation]);

  const onKey = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        if (suggestion) {
          run();
        } else {
          void submit();
        }
      } else if (e.key === 'Escape') {
        e.preventDefault();
        setOpen(false);
      } else if (e.key === 'Tab' && suggestion) {
        e.preventDefault();
        editAndRun();
      }
    },
    [suggestion, submit, run, editAndRun]
  );

  // Global Ctrl/Cmd+K to toggle the bar — only when the terminal pane has focus.
  useEffect(() => {
    const onGlobalKey = (e: KeyboardEvent): void => {
      const isCmdK = (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k';
      if (!isCmdK) return;
      // Only intercept when focus is inside a terminal pane.
      const focused = document.activeElement;
      const inTerminal =
        focused?.closest?.('[data-vlm-terminal-pane]') !== null ||
        focused?.tagName === 'CANVAS' /* xterm renders to canvas */;
      if (inTerminal) {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    document.addEventListener('keydown', onGlobalKey);
    return () => document.removeEventListener('keydown', onGlobalKey);
  }, []);

  if (!open) {
    return (
      <div className="flex shrink-0 items-center gap-1 border-b border-border-faint bg-bg-base px-2 py-1">
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Open terminal AI bar"
          title="Ask AI for a command (Ctrl/Cmd+K)"
          className="flex items-center gap-1.5 rounded px-2 py-1 text-[11px] text-text-tertiary transition-colors hover:bg-bg-elevated hover:text-text-secondary"
        >
          <Sparkles className="h-3 w-3" />
          <span>Ask AI</span>
          <span className="vlm-mono-caps ml-1 rounded bg-white/[0.06] px-1 text-[9px] tracking-[0.12em] text-text-muted">
            ⌘K
          </span>
        </button>
        <button
          type="button"
          onClick={() => void explain()}
          disabled={!activeSessionId || explainLoading}
          aria-label="Explain last terminal error"
          title="Explain the last error in this terminal"
          className="flex items-center gap-1.5 rounded px-2 py-1 text-[11px] text-text-tertiary transition-colors hover:bg-bg-elevated hover:text-text-secondary disabled:cursor-not-allowed disabled:opacity-40"
        >
          {explainLoading ? (
            <Loader2 className="h-3 w-3 animate-spin" />
          ) : (
            <AlertOctagon className="h-3 w-3" />
          )}
          <span>Explain error</span>
        </button>
      </div>
    );
  }

  return (
    <div className="flex shrink-0 flex-col gap-1.5 border-b border-border-faint bg-bg-base px-2 py-1.5">
      <div className="flex items-center gap-1.5">
        <Sparkles className="h-3.5 w-3.5 shrink-0 text-text-tertiary" />
        <input
          ref={inputRef}
          type="text"
          value={prompt}
          onChange={(e) => {
            setPrompt(e.target.value);
            if (suggestion) setSuggestion(null);
          }}
          onKeyDown={onKey}
          placeholder="Ask for a shell command — e.g. find files over 1MB"
          className="flex-1 bg-transparent text-[12.5px] text-text-primary outline-none placeholder:text-text-muted"
          aria-label="Ask AI for a shell command"
        />
        {loading && <Loader2 className="h-3 w-3 shrink-0 animate-spin text-text-tertiary" />}
        {!loading && !suggestion && prompt.trim().length > 0 && (
          <button
            type="button"
            onClick={() => void submit()}
            aria-label="Suggest command"
            title="Suggest (Enter)"
            className="inline-flex shrink-0 items-center gap-1 rounded bg-text-primary/10 px-2 py-0.5 text-[11px] text-text-primary transition-colors hover:bg-text-primary/15"
          >
            <Wand2 className="h-3 w-3" />
            Suggest
          </button>
        )}
        <button
          type="button"
          onClick={() => setOpen(false)}
          aria-label="Close AI bar"
          title="Close (Esc)"
          className="ml-0.5 shrink-0 rounded p-1 text-text-muted transition-colors hover:text-text-secondary"
        >
          <X className="h-3 w-3" />
        </button>
      </div>

      {error && (
        <div className="flex items-center gap-1.5 px-1 text-[11px] text-rose-400">
          {error}
        </div>
      )}

      {suggestion && (
        <div className="flex items-center gap-2 rounded-md border border-border-faint bg-bg-elevated px-2 py-1.5">
          <span
            className="grid h-4 w-4 shrink-0 place-items-center rounded text-[#4ade80]"
            style={{ background: 'rgba(74, 222, 128, 0.12)' }}
            aria-hidden
          >
            <Sparkles className="h-2.5 w-2.5" />
          </span>
          <code className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-text-secondary">
            {suggestion}
          </code>
          <button
            type="button"
            onClick={editAndRun}
            aria-label="Edit suggestion before running"
            title="Edit (Tab)"
            className="inline-flex shrink-0 items-center rounded px-1.5 py-0.5 text-[10.5px] text-text-tertiary transition-colors hover:text-text-secondary"
          >
            Edit
          </button>
          <button
            type="button"
            onClick={run}
            disabled={!activeSessionId}
            aria-label="Run suggested command"
            title={
              activeSessionId
                ? 'Run in active terminal (Enter)'
                : 'Open a terminal first'
            }
            className={[
              'inline-flex shrink-0 items-center gap-1 rounded px-2 py-0.5 text-[11px] transition-colors',
              activeSessionId
                ? 'bg-text-primary/10 text-text-primary hover:bg-text-primary/15'
                : 'cursor-not-allowed text-text-muted'
            ].join(' ')}
          >
            Run
            <ArrowRight className="h-3 w-3" />
          </button>
        </div>
      )}

      {explanation && (
        <div className="rounded-md border border-border-faint bg-bg-elevated px-2 py-1.5">
          <div className="mb-1 flex items-center gap-1.5">
            <span
              className="grid h-4 w-4 shrink-0 place-items-center rounded"
              style={{ background: 'rgba(245,166,35,0.12)', color: '#f59e0b' }}
              aria-hidden
            >
              <AlertOctagon className="h-2.5 w-2.5" />
            </span>
            <span className="vlm-mono-caps text-[9.5px] tracking-[0.14em] text-text-tertiary">
              Explanation
            </span>
            <button
              type="button"
              onClick={copyExplanation}
              aria-label={copiedExplain ? 'Copied' : 'Copy explanation'}
              title={copiedExplain ? 'Copied' : 'Copy'}
              className="ml-auto rounded p-0.5 text-text-muted transition-colors hover:text-text-secondary"
            >
              {copiedExplain ? (
                <Check className="h-3 w-3 text-emerald-400" />
              ) : (
                <Copy className="h-3 w-3" />
              )}
            </button>
            <button
              type="button"
              onClick={() => setExplanation(null)}
              aria-label="Dismiss explanation"
              title="Dismiss"
              className="rounded p-0.5 text-text-muted transition-colors hover:text-text-secondary"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
          <p className="whitespace-pre-wrap text-[11.5px] leading-[1.55] text-text-secondary">
            {explanation}
          </p>
        </div>
      )}
    </div>
  );
}
