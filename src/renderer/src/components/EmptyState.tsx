import { ArrowUpRight } from 'lucide-react';
import { useCallback } from 'react';
import { useChat } from '@/stores/chat';
import { host } from '@/lib/host';
import { BrandMark } from './BrandMark';
import { useT, type TranslationKey } from '@/i18n';

/**
 * EmptyState — tight landing surface with horizontal suggestion chips.
 *
 * Changes from previous version:
 *   - BrandMark shrunk to 40px
 *   - Sub-title shorter: "Agentic coding companion."
 *   - 4 suggestion chips laid out horizontally (wrapping)
 *   - "@codebase to search semantically" hint below chips
 *   - Clicking a chip sends immediately (same as before)
 */

const SUGGESTION_KEYS: readonly TranslationKey[] = [
  'empty.suggestExplore',
  'empty.suggestTest',
  'empty.suggestRefactor',
  'empty.suggestCallSites',
];

export function EmptyState() {
  const tt = useT();
  const setDraft = useChat((s) => s.setDraft);
  const configured = useChat((s) => s.configuredProviders);
  const hasKey = configured.length > 0;

  const handleSuggestion = useCallback((text: string) => {
    setDraft(text);
  }, [setDraft]);

  return (
    <div className="relative flex flex-1 flex-col items-center justify-center overflow-hidden px-6 py-10">
      {/* Oversized V slab watermark — single distinctive identity moment */}
      <div
        aria-hidden
        className="pointer-events-none absolute -top-8 right-[-30%] opacity-[0.06]"
        style={{ width: 380, height: 380 }}
      >
        <svg viewBox="0 0 32 32" className="h-full w-full" fill="none">
          <path d="M4 5 L10 5 L16 19 L22 5 L28 5 L16 27 Z" fill="#ffffff" />
        </svg>
      </div>

      <div className="relative z-10 flex flex-col items-center gap-4 text-center max-w-[540px]">
        <BrandMark size={40} />

        <div>
          <h1 className="vlm-h1" style={{ fontSize: '28px' }}>Vellum Code</h1>
          <p className="mt-1.5 text-[12.5px] leading-relaxed text-text-secondary">
            {tt('empty.tagline')}
          </p>
        </div>

        {!hasKey && (
          <button
            type="button"
            onClick={() =>
              host.send({
                type: 'open-external',
                url: 'https://console.anthropic.com/settings/keys'
              })
            }
            className="vlm-cta"
          >
            {tt('empty.getKey')}
            <ArrowUpRight className="h-3.5 w-3.5" />
          </button>
        )}

        {/* Horizontal chip strip */}
        <div className="flex flex-wrap justify-center gap-1.5 mt-1">
          {SUGGESTION_KEYS.map((key) => {
            const s = tt(key);
            return (
              <button
                key={key}
                type="button"
                onClick={() => handleSuggestion(s)}
                className="vlm-chat-empty-chip"
              >
                {s}
              </button>
            );
          })}
        </div>

        {/* Semantic search hint */}
        <p className="text-[11px] text-text-muted">
          {tt('empty.hintPrefix')}{' '}
          <code className="rounded bg-bg-elevated px-1 py-0.5 font-mono text-[10.5px] text-text-tertiary">
            @codebase
          </code>{' '}
          {tt('empty.hintSuffix')}
        </p>
      </div>
    </div>
  );
}
