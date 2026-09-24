import { useEffect, useMemo, useState, useCallback } from 'react';
import { FilePath } from '@/components/FilePath';
import { Copy, Check, Import, Loader2, SquareTerminal, Code, Workflow, type LucideIcon } from 'lucide-react';
import { getHighlighter, resolveLang } from '@/lib/shiki-highlighter';
import { langLabel, shellPromptOf, shellLineKinds } from '@/lib/code-block';
import { peekFile } from '@/lib/file-peek';
import { toast } from '@/lib/toast';
import { unwrapIpcError } from '@/lib/ipc-error';
import { useT, pluralKey } from '@/i18n';
import { cn } from '@/lib/cn';
import { MermaidBlock } from './MermaidBlock';

/**
 * A fenced code block: one raised slab — the label and the code on the same
 * ground, lit along its top edge — rather than a header over a well sunk into
 * the page. A block is a thing the reader picks up and uses, so it stands UP
 * from the conversation; the old well sat on the page's darkest ground, a
 * shade under the answer around it, and read as a hole (user screenshot
 * 2026-09-24, "çok fakir gözüküyor").
 *
 * A shell block is set as a terminal: its commands carry the prompt they were
 * typed at in a quiet column of their own, and the lines that were not typed —
 * comments, continuations, a heredoc's body, every line of a script — keep the
 * column empty, so the text still lines up (lib/code-block `shellLineKinds`).
 * The prompt is drawn, not written: Copy and a selection take the bytes as
 * the fence has them.
 *
 * Async highlight: plain text on first paint, Shiki's HTML once the bundle has
 * resolved. Both carry the same per-line classes, so the prompt column does
 * not arrive late and shift the code.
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

/** Long blocks fold past this many lines; the fold shows the first 24em. */
const FOLD_THRESHOLD = 50;
/** Below this, a line count adds nothing the eye does not already see. */
const COUNT_LINES_FROM = 8;

function iconFor(lang: string | undefined, prompt: string | null, prose: boolean): LucideIcon | null {
  if (prompt) return SquareTerminal;
  if (lang === 'mermaid') return Workflow;
  // Prose in a fence has no language to name, and a mark alone would be a
  // label with nothing to say.
  if (prose) return null;
  return Code;
}

export function MarkdownCodeBlock({ code, lang, filePath }: Props) {
  const tt = useT();
  const [html, setHtml] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const resolved = resolveLang(lang);
  const label = lang === 'mermaid' ? 'Mermaid' : langLabel(resolved, lang);
  const prompt = shellPromptOf(lang);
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
  const Icon = iconFor(lang, prompt, isProse);
  const kinds = useMemo(() => (prompt ? shellLineKinds(code) : null), [code, prompt]);
  /** A script has no typed lines, and then no prompt column either: an empty
   *  gutter down a program's left edge would be a margin for nothing. */
  const promptColumn = !!kinds?.includes('command');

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
            transformers: kinds
              ? [
                  {
                    line(node, line) {
                      if (kinds[line - 1] === 'bare') this.addClassToHast(node, 'is-bare');
                    },
                  },
                ]
              : [],
          });
          setHtml(out);
        } catch {
          // Unknown lang at runtime — keep plain fallback.
          setHtml(null);
        }
      });
    }, DEBOUNCE_MS);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [code, resolved, kinds]);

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
      if (r.noop) toast.info(tt('code.alreadyMatches', { path: filePath }));
      else if (r.applied) toast.success(tt('code.applied', { path: filePath }));
      // Rejected in the overlay — the overlay itself was the feedback.
    } catch (err) {
      toast.error(unwrapIpcError(err));
    } finally {
      setApplying(false);
    }
  }, [filePath, code, applying, tt]);

  const lineCount = code.split('\n').length;
  const [expanded, setExpanded] = useState(false);
  const foldable = lineCount > FOLD_THRESHOLD;
  const folded = foldable && !expanded;
  const foldStyle = folded ? { maxHeight: '24em', overflow: 'hidden' } : undefined;

  const bodyClass = cn(
    'vlm-md-code-body',
    !html && 'vlm-md-code-fallback',
    !html && isProse && 'vlm-md-code-body--prose',
    folded && 'vlm-md-code-body--folded'
  );

  return (
    <div
      className={cn('vlm-md-code', promptColumn && 'vlm-md-code--shell')}
      data-prompt={promptColumn ? prompt ?? undefined : undefined}
    >
      <div className="vlm-md-code-header">
        <span className="vlm-md-code-lang">
          {Icon && <Icon strokeWidth={1.75} aria-hidden />}
          {label}
        </span>
        {filePath && (
          <button
            type="button"
            className="vlm-md-code-path"
            onClick={() => peekFile(filePath)}
            title={tt('code.open', { path: filePath })}
          >
            <FilePath path={filePath} />
          </button>
        )}
        {lineCount >= COUNT_LINES_FROM && (
          <span className="vlm-md-code-meta">{tt(pluralKey('code.lines', lineCount), { count: lineCount })}</span>
        )}
        {filePath && (
          <button
            type="button"
            className="vlm-md-code-icon-btn"
            onClick={() => void handleApply()}
            disabled={applying}
            aria-label={tt('code.applyTo', { path: filePath })}
            title={tt('code.applyTo', { path: filePath })}
          >
            {applying ? <Loader2 className="animate-spin" aria-hidden /> : <Import aria-hidden />}
          </button>
        )}
        <button type="button" className={cn('vlm-md-code-copy', copied && 'is-done')} onClick={handleCopy}>
          {copied ? <Check className="vlm-check-in" aria-hidden /> : <Copy aria-hidden />}
          <span>{copied ? tt('common.copied') : tt('code.copy')}</span>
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
          className={bodyClass}
          style={foldStyle}
          // Shiki output is sanitised HTML wrapping <pre><code>…</code></pre>
          // with inline styles for token colours. Safe to mount.
          dangerouslySetInnerHTML={{ __html: html }}
        />
      ) : (
        <pre className={bodyClass} style={foldStyle}>
          {kinds && promptColumn ? (
            // The same per-line shape Shiki emits, so the prompt column is
            // there on the first paint and nothing moves when colour arrives.
            <code>
              {code.split('\n').map((line, i) => (
                <span key={i}>
                  <span className={cn('line', kinds[i] === 'bare' && 'is-bare')}>{line}</span>
                  {i < kinds.length - 1 ? '\n' : null}
                </span>
              ))}
            </code>
          ) : (
            <code>{code}</code>
          )}
        </pre>
      )}
      {foldable && (
        <button
          type="button"
          onClick={() => setExpanded((e) => !e)}
          className="vlm-md-code-fold"
          aria-expanded={expanded}
        >
          {expanded ? tt('code.collapse') : tt('code.showAll', { count: lineCount })}
        </button>
      )}
    </div>
  );
}
