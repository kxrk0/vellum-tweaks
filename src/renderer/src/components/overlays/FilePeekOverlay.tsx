import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { X, Copy, Check, FileText, AtSign, Globe, ExternalLink } from 'lucide-react';
import { cn } from '@/lib/cn';
import { useChat } from '@/stores/chat';
import { useRegisterOverlay } from '@/stores/overlay-stack';
import { getHighlighter, resolveLang, type SupportedLang } from '@/lib/shiki-highlighter';
import { FILE_PEEK_EVENT, toWorkspaceRelative, type FilePeekRequest } from '@/lib/file-peek';
import { useDialogFocus } from '@/hooks/useDialogFocus';
import { isPreviewablePath, previewHtml } from '@/lib/html-preview';
import { toast } from '@/lib/toast';
import { t, useT } from '@/i18n';

/**
 * FilePeekOverlay — read-only file preview reachable from any file:line in
 * the timeline (diagnostics rows, search results, file trees). Opens on the
 * vlm:peek-file event, loads the file over the editor IPC surface, Shiki-
 * highlights a window around the target line, scrolls to it, and highlights
 * the row. Esc or click-outside closes. No editing — the Hub is GUI-first;
 * this is a peek, not an editor.
 */

/** Highlight at most this many lines per window — keeps Shiki fast on big files. */
const WINDOW_LINES = 400;
/** Files at or under this many lines render in full (no windowing). */
const FULL_RENDER_LINES = 800;

interface LoadedPeek {
  path: string;
  lines: string[];
  language: string;
  /** 1-based first line of the rendered window. */
  startLine: number;
  targetLine?: number;
  totalLines: number;
  /** Full file content — kept only for previewable markup (.html/.svg). */
  raw?: string;
}

interface TokenLine {
  parts: Array<{ text: string; color?: string }>;
}

export function FilePeekOverlay() {
  const tt = useT();
  const [peek, setPeek] = useState<LoadedPeek | null>(null);
  const [tokens, setTokens] = useState<TokenLine[] | null>(null);
  const [copied, setCopied] = useState(false);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const workspaceRoot = useChat((s) => s.workspaceRoot);
  const open = peek !== null;
  useRegisterOverlay('file-peek', open);
  useDialogFocus(open, panelRef);

  const close = useCallback(() => {
    setPeek(null);
    setTokens(null);
    setCopied(false);
  }, []);

  // ── Open on vlm:peek-file ─────────────────────────────────────────────────
  useEffect(() => {
    function onPeek(e: Event): void {
      const { path, line } = (e as CustomEvent<FilePeekRequest>).detail;
      const rel = toWorkspaceRelative(path, workspaceRoot);
      if (!rel) {
        toast.error(t('peek.outsideWorkspace', { path }));
        return;
      }
      void window.api.editor
        .openFile(rel)
        .then((f) => {
          const lines = f.content.split('\n');
          let startLine = 1;
          let windowLen = lines.length;
          if (lines.length > FULL_RENDER_LINES) {
            windowLen = WINDOW_LINES;
            const target = line ?? 1;
            startLine = Math.max(1, target - Math.floor(WINDOW_LINES / 2));
            if (startLine + WINDOW_LINES - 1 > lines.length) {
              startLine = Math.max(1, lines.length - WINDOW_LINES + 1);
            }
          }
          setTokens(null);
          setPeek({
            path: f.path,
            lines: lines.slice(startLine - 1, startLine - 1 + windowLen),
            language: f.language,
            startLine,
            ...(line != null ? { targetLine: line } : {}),
            totalLines: lines.length,
            ...(isPreviewablePath(f.path) ? { raw: f.content } : {}),
          });
        })
        .catch(() => {
          toast.error(t('peek.openFailed', { path: rel }));
        });
    }
    window.addEventListener(FILE_PEEK_EVENT, onPeek);
    return () => window.removeEventListener(FILE_PEEK_EVENT, onPeek);
  }, [workspaceRoot]);

  // ── Esc closes ────────────────────────────────────────────────────────────
  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent): void {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close();
      }
    }
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, close]);

  // ── Shiki highlight (async, plain-mono fallback while loading) ───────────
  const lang: SupportedLang | null = useMemo(
    () => (peek ? resolveLang(peek.language) ?? resolveLang(peek.path.split('.').pop()) : null),
    [peek]
  );
  useEffect(() => {
    if (!peek || !lang) return;
    let cancelled = false;
    void getHighlighter().then((h) => {
      if (cancelled) return;
      try {
        const result = h.codeToTokens(peek.lines.join('\n'), {
          lang,
          theme: 'github-dark-default',
        });
        setTokens(
          result.tokens.map((line) => ({
            parts: line.map((t) => ({ text: t.content, ...(t.color ? { color: t.color } : {}) })),
          }))
        );
      } catch {
        setTokens(null);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [peek, lang]);

  // ── Scroll target line into view once content is rendered ────────────────
  useEffect(() => {
    if (!peek) return;
    const el = bodyRef.current?.querySelector<HTMLElement>('[data-peek-target="true"]');
    el?.scrollIntoView({ block: 'center' });
  }, [peek, tokens]);

  const handleCopyPath = useCallback(() => {
    if (!peek) return;
    void navigator.clipboard.writeText(peek.path).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    });
  }, [peek]);

  const handleMention = useCallback(() => {
    if (!peek) return;
    window.dispatchEvent(
      new CustomEvent('vlm:fill-chat-input', { detail: { text: '@' + peek.path + ' ' } })
    );
    close();
  }, [peek, close]);

  if (!peek) return null;

  const windowed = peek.totalLines > peek.lines.length;

  return (
    <div className="vlm-filepeek-backdrop" onMouseDown={close} role="presentation">
      <div
        ref={panelRef}
        className="vlm-filepeek-panel"
        role="dialog"
        aria-modal="true"
        aria-label={tt('peek.ariaLabel', { path: peek.path })}
        tabIndex={-1}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="vlm-filepeek-header">
          <FileText size={13} strokeWidth={1.75} className="vlm-filepeek-icon" />
          <span className="vlm-filepeek-path" title={peek.path}>
            {peek.path}
            {peek.targetLine != null && <span className="vlm-filepeek-line">:{peek.targetLine}</span>}
          </span>
          {windowed && (
            <span className="vlm-filepeek-window">
              {tt('peek.window', {
                start: peek.startLine,
                end: peek.startLine + peek.lines.length - 1,
                total: peek.totalLines,
              })}
            </span>
          )}
          {peek.raw !== undefined && (
            <button
              type="button"
              className="vlm-filepeek-action"
              onClick={() => previewHtml(peek.raw!, peek.path)}
              title={tt('peek.renderedPreview')}
              aria-label={tt('peek.openRendered')}
            >
              <Globe size={12} strokeWidth={2} />
            </button>
          )}
          <button
            type="button"
            className="vlm-filepeek-action"
            onClick={handleMention}
            title={tt('peek.mention')}
            aria-label={tt('peek.mentionAria')}
          >
            <AtSign size={12} strokeWidth={2} />
          </button>
          <button
            type="button"
            className="vlm-filepeek-action"
            onClick={() => {
              void window.api.editorWindow.open(peek.path);
              close();
            }}
            title={tt('peek.openInEditorWindow')}
            aria-label={tt('peek.openInEditorWindow')}
          >
            <ExternalLink size={12} strokeWidth={2} />
          </button>
          <button
            type="button"
            className="vlm-filepeek-action"
            onClick={handleCopyPath}
            title={copied ? tt('common.copied') : tt('peek.copyPath')}
            aria-label={tt('peek.copyPathAria')}
          >
            {copied ? <Check size={12} strokeWidth={2} className="vlm-check-in" /> : <Copy size={12} strokeWidth={2} />}
          </button>
          <button
            type="button"
            className="vlm-filepeek-action"
            onClick={close}
            title={tt('common.close')}
            aria-label={tt('peek.close')}
          >
            <X size={13} strokeWidth={2} />
          </button>
        </div>
        <div className="vlm-filepeek-body" ref={bodyRef}>
          {peek.lines.map((raw, i) => {
            const lineNo = peek.startLine + i;
            const isTarget = peek.targetLine === lineNo;
            const tokenLine = tokens?.[i];
            return (
              <div
                key={lineNo}
                className={cn('vlm-filepeek-row', isTarget && 'is-target')}
                {...(isTarget ? { 'data-peek-target': 'true' } : {})}
              >
                <span className="vlm-filepeek-num">{lineNo}</span>
                <span className="vlm-filepeek-code">
                  {tokenLine
                    ? tokenLine.parts.map((p, pi) => (
                        <span key={pi} style={p.color ? { color: p.color } : undefined}>
                          {p.text}
                        </span>
                      ))
                    : raw || ' '}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
