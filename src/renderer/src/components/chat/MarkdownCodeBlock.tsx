import { useEffect, useState, useCallback } from 'react';
import { FilePath } from '@/components/FilePath';
import { Copy, Check, Import, Loader2 } from 'lucide-react';
import { getHighlighter, resolveLang } from '@/lib/shiki-highlighter';
import { peekFile } from '@/lib/file-peek';
import { toast } from '@/lib/toast';
import { unwrapIpcError } from '@/lib/ipc-error';
import { MermaidBlock } from './MermaidBlock';

/**
 * Fenced markdown code block with Shiki syntax highlighting + a small
 * "lang" pill and copy affordance. Designed for assistant message bodies
 * — matches Codex's transcript code block aesthetic: a discreet language
 * label top-left, a one-click copy top-right, and tokens coloured by
 * GitHub Dark.
 *
 * Async highlight: we render plain mono text on first paint, then swap
 * to highlighted HTML once the Shiki bundle has resolved. Subsequent
 * paints of the same code skip the work (highlighter cache makes this
 * idempotent). Falls back to plain rendering when the language isn't
 * in the curated set, so unknown grammars never break the layout.
 */

interface Props {
  /** Raw source code — string content of the fenced block. */
  code: string;
  /** Language id (from `language-xxx` className). May be undefined for
   *  bare ``` blocks; we render plain mono in that case. */
  lang?: string;
  /** Workspace-relative path from fence meta (```ts title=src/foo.ts) —
   *  rendered as a click-to-peek path in the header. */
  filePath?: string;
}

export function MarkdownCodeBlock({ code, lang, filePath }: Props) {
  const [html, setHtml] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const resolved = resolveLang(lang);
  const displayLang = resolved ?? (lang || 'text');
  /**
   * A fence whose author said "text" — or said nothing — is not code.
   *
   * Models fence long prose this way constantly: a brief, a prompt, a plan.
   * Six hundred lines of Turkish in a 12px mono face is a wall nobody reads
   * (user screenshot 2026-09-14), and no renderer may style the INSIDE of a
   * fence — the point of a fence is that its content is literal. What it may
   * choose is the face, and prose belongs in the reading face.
   *
   * Narrow on purpose: a fence that NAMES a language stays mono even when the
   * highlighter has never heard of it, because naming one is the author
   * saying this is code.
   */
  const isProse = !lang || /^(text|txt|plain|plaintext)$/i.test(lang);

  useEffect(() => {
    if (!resolved) {
      setHtml(null);
      return;
    }
    let cancelled = false;
    // Debounce: a streaming fenced block grows char-by-char, and Shiki does a
    // full lexer pass per call. Highlighting every frame is a frame-killer, so
    // wait until the code stops growing for DEBOUNCE_MS and show plain mono in
    // the meantime (the null-html fallback below renders plain <pre>).
    const DEBOUNCE_MS = 150;
    const timer = setTimeout(() => {
      void getHighlighter().then((h) => {
        if (cancelled) return;
        try {
          // Dual-theme output: every token carries --shiki-dark/--shiki-light
          // custom props; globals.css flips which one paints per [data-theme].
          const out = h.codeToHtml(code, {
            lang: resolved,
            themes: { dark: 'github-dark-default', light: 'github-light-default' },
            defaultColor: false,
          });
          setHtml(out);
        } catch {
          // Unknown lang at runtime — keep plain fallback.
          setHtml(null);
        }
      });
    }, DEBOUNCE_MS);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [code, resolved]);

  const handleCopy = useCallback(() => {
    void navigator.clipboard.writeText(code).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    });
  }, [code]);

  // Apply — a path-tagged block routes through the diff-approval queue and
  // lands in the file on accept (ask/plan answers become one-click edits).
  const [applying, setApplying] = useState(false);
  const handleApply = useCallback(async () => {
    if (!filePath || applying) return;
    setApplying(true);
    try {
      const r = await window.api.snippet.apply(filePath, code);
      if (r.noop) toast.info(`${filePath} already matches this block.`);
      else if (r.applied) toast.success(`Applied to ${filePath}.`);
      // Rejected in the overlay — the overlay itself was the feedback.
    } catch (err) {
      toast.error(unwrapIpcError(err));
    } finally {
      setApplying(false);
    }
  }, [filePath, code, applying]);

  // Render long blocks with a fold control. Cap is high enough that
  // typical 30-50 line snippets render in full; anything bigger gets
  // the disclosure so the timeline doesn't grow unbounded.
  const lineCount = code.split('\n').length;
  const FOLD_THRESHOLD = 50;
  const [expanded, setExpanded] = useState(false);
  const foldable = lineCount > FOLD_THRESHOLD;

  // Metrics — shown only for non-trivial blocks. < 8 lines is too short for
  // line count to add information; bytes are still useful for snippets that
  // wrap into the model context (1KB threshold).
  const bytes = new Blob([code]).size;
  const showMetrics = lineCount >= 8 || bytes >= 1024;
  const fmtBytes = (n: number): string =>
    n >= 1024 ? `${(n / 1024).toFixed(1)}KB` : `${n}B`;

  return (
    <div className="vlm-md-code">
      <div className="vlm-md-code-header">
        <span className="vlm-md-code-lang">{displayLang}</span>
        {filePath && (
          <button
            type="button"
            className="vlm-md-code-path"
            onClick={() => peekFile(filePath)}
            title={`Peek ${filePath}`}
          >
            <FilePath path={filePath} />
          </button>
        )}
        {showMetrics && (
          <span className="font-mono text-[10px] text-text-muted tabular-nums">
            {lineCount}L · {fmtBytes(bytes)}
          </span>
        )}
        {filePath && (
          <button
            type="button"
            className="vlm-md-code-copy"
            onClick={() => void handleApply()}
            disabled={applying}
            aria-label={`Apply to ${filePath}`}
            title={`Apply to ${filePath}`}
          >
            {applying
              ? <Loader2 className="h-3 w-3 animate-spin" />
              : <Import className="h-3 w-3" />}
          </button>
        )}
        <button
          type="button"
          className="vlm-md-code-copy"
          onClick={handleCopy}
          aria-label={copied ? 'Copied' : 'Copy code'}
          title={copied ? 'Copied' : 'Copy'}
        >
          {copied ? <Check className="h-3 w-3 vlm-check-in" /> : <Copy className="h-3 w-3" />}
        </button>
      </div>
      {lang === 'mermaid' ? (
        <MermaidBlock
          code={code}
          fallback={
            <pre className="vlm-md-code-body vlm-md-code-fallback">
              <code>{code}</code>
            </pre>
          }
        />
      ) : html ? (
        <div
          className={`vlm-md-code-body ${foldable && !expanded ? 'vlm-md-code-body--folded' : ''}`}
          style={foldable && !expanded ? { maxHeight: '24em', overflow: 'hidden' } : undefined}
          // Shiki output is sanitised HTML wrapping <pre><code>…</code></pre>
          // with inline styles for token colours. Safe to mount.
          dangerouslySetInnerHTML={{ __html: html }}
        />
      ) : (
        <pre
          className={[
            'vlm-md-code-body',
            'vlm-md-code-fallback',
            isProse ? 'vlm-md-code-body--prose' : '',
            foldable && !expanded ? 'vlm-md-code-body--folded' : '',
          ]
            .filter(Boolean)
            .join(' ')}
          style={foldable && !expanded ? { maxHeight: '24em', overflow: 'hidden' } : undefined}
        >
          <code>{code}</code>
        </pre>
      )}
      {foldable && (
        <button
          type="button"
          onClick={() => setExpanded((e) => !e)}
          className="vlm-focus-ring vlm-press w-full border-t border-border-faint bg-bg-surface px-3 py-1.5 font-mono text-[10.5px] uppercase tracking-[0.08em] text-text-tertiary transition-colors hover:bg-[var(--vlm-soft-bg-hover)] hover:text-text-primary"
          aria-expanded={expanded}
        >
          {expanded
            ? `Collapse · ${lineCount} lines`
            : `Show all · ${lineCount - 24} more lines`}
        </button>
      )}
    </div>
  );
}
