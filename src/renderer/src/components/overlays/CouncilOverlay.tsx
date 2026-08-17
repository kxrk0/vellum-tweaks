import { useEffect, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import { X, ArrowRight, TriangleAlert } from 'lucide-react';
import { REMARK_PLUGINS, ANSWER_MARKDOWN } from '../message/markdown-config';
import { useT } from '@/i18n';
import type { CouncilAnswer } from '@shared/types';

interface CouncilResult {
  prompt: string;
  answers: CouncilAnswer[];
}

/**
 * CouncilOverlay — side-by-side second opinions. The /council slash runs the
 * same prompt through up to three configured models; this surface compares
 * their answers. "Use this" feeds the chosen approach into the composer via
 * the vlm:fill-chat-input bus — council advises, the main agent executes.
 */
export function CouncilOverlay() {
  const tt = useT();
  const [result, setResult] = useState<CouncilResult | null>(null);

  useEffect(() => {
    const onResult = (e: Event): void => {
      const detail = (e as CustomEvent<CouncilResult>).detail;
      if (detail && Array.isArray(detail.answers)) setResult(detail);
    };
    window.addEventListener('vlm:council-result', onResult);
    return () => window.removeEventListener('vlm:council-result', onResult);
  }, []);

  useEffect(() => {
    if (!result) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setResult(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [result]);

  if (!result) return null;

  const applyAnswer = (a: CouncilAnswer): void => {
    window.dispatchEvent(
      new CustomEvent('vlm:fill-chat-input', {
        detail: {
          text: `Proceed with this approach (proposed by ${a.model}):\n\n${a.text}`,
        },
      })
    );
    setResult(null);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6"
      onClick={() => setResult(null)}
    >
      <div
        className="flex max-h-[84vh] w-[1080px] max-w-[96vw] flex-col rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] shadow-[var(--shadow-pop)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 border-b border-[var(--border-faint)] px-4 py-3">
          <div className="min-w-0 flex-1">
            <div className="vlm-mono-caps">{tt('council.title')}</div>
            <div className="mt-0.5 truncate text-[13px] text-text-secondary" title={result.prompt}>
              {result.prompt}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setResult(null)}
            className="shrink-0 rounded p-1 text-text-muted hover:bg-[var(--bg-elevated)] hover:text-text-secondary"
            aria-label={tt('common.close')}
          >
            <X size={14} />
          </button>
        </div>
        <div
          className="grid min-h-0 flex-1 gap-px overflow-auto bg-[var(--border-faint)]"
          style={{ gridTemplateColumns: `repeat(${Math.max(1, result.answers.length)}, minmax(0, 1fr))` }}
        >
          {result.answers.map((a) => (
            <div key={`${a.provider}:${a.model}`} className="flex min-h-0 flex-col bg-[var(--bg-surface)]">
              <div className="flex items-center gap-2 border-b border-[var(--border-faint)] px-3 py-2">
                <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-text-primary" title={`${a.provider} · ${a.model}`}>
                  {a.model}
                </span>
                <span className="shrink-0 font-mono text-[10px] text-text-muted">
                  {(a.ms / 1000).toFixed(1)}s
                </span>
                {!a.error && (
                  <button
                    type="button"
                    onClick={() => applyAnswer(a)}
                    className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[var(--border)] px-2 py-0.5 text-[11px] text-text-secondary transition-colors hover:border-[var(--border-strong)] hover:text-text-primary"
                  >
                    {tt('council.useThis')}
                    <ArrowRight size={11} aria-hidden />
                  </button>
                )}
              </div>
              <div className="min-h-0 flex-1 overflow-auto px-3 py-2.5">
                {a.error ? (
                  <div className="flex items-start gap-2 text-[12.5px] text-[var(--danger)]">
                    <TriangleAlert size={13} className="mt-0.5 shrink-0" aria-hidden />
                    <span className="break-words">{a.error}</span>
                  </div>
                ) : (
                  <div className="prose-vellum vlm-md-root text-[13px] leading-[1.65] text-text-secondary">
                    <ReactMarkdown remarkPlugins={REMARK_PLUGINS} components={ANSWER_MARKDOWN}>
                      {a.text}
                    </ReactMarkdown>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
