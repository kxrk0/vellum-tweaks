import { useEffect, useState, useCallback } from 'react';
import { Copy, Check } from 'lucide-react';
import { getHighlighter, resolveLang } from '@/lib/shiki-highlighter';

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
}

export function MarkdownCodeBlock({ code, lang }: Props) {
  const [html, setHtml] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const resolved = resolveLang(lang);
  const displayLang = resolved ?? (lang || 'text');

  useEffect(() => {
    if (!resolved) {
      setHtml(null);
      return;
    }
    let cancelled = false;
    void getHighlighter().then((h) => {
      if (cancelled) return;
      try {
        const out = h.codeToHtml(code, {
          lang: resolved,
          theme: 'github-dark-default',
        });
        setHtml(out);
      } catch {
        // Unknown lang at runtime — keep plain fallback.
        setHtml(null);
      }
    });
    return () => { cancelled = true; };
  }, [code, resolved]);

  const handleCopy = useCallback(() => {
    void navigator.clipboard.writeText(code).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    });
  }, [code]);

  return (
    <div className="vlm-md-code">
      <div className="vlm-md-code-header">
        <span className="vlm-md-code-lang">{displayLang}</span>
        <button
          type="button"
          className="vlm-md-code-copy"
          onClick={handleCopy}
          aria-label={copied ? 'Copied' : 'Copy code'}
          title={copied ? 'Copied' : 'Copy'}
        >
          {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
        </button>
      </div>
      {html ? (
        <div
          className="vlm-md-code-body"
          // Shiki output is sanitised HTML wrapping <pre><code>…</code></pre>
          // with inline styles for token colours. Safe to mount.
          dangerouslySetInnerHTML={{ __html: html }}
        />
      ) : (
        <pre className="vlm-md-code-body vlm-md-code-fallback">
          <code>{code}</code>
        </pre>
      )}
    </div>
  );
}
