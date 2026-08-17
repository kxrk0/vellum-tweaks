/**
 * ShareOverlay — preview the current conversation as Markdown with Copy /
 * Download actions. Opens when the renderer dispatches `vlm:open-share` —
 * the /share slash command, the export menu, etc.
 *
 * Distinct from ChatSharePlaceholder (which handles vellum://chat/share/<id>
 * deep-link landings from a future remote-sharing feature).
 */

import { useEffect, useState } from 'react';
import { Copy, Check, Download, Github, Loader2, X } from 'lucide-react';
import { useChat } from '@/stores/chat';
import { toast } from '@/lib/toast';
import { unwrapIpcError } from '@/lib/ipc-error';
import { t } from '@/i18n';

/** Module-level dispatcher so the slash command and any other caller can
 *  open the overlay without owning the state. */
export function openShareOverlay(): void {
  window.dispatchEvent(new CustomEvent('vlm:open-share'));
}

interface SerializeFn {
  (turns: ReturnType<typeof useChat.getState>['turns']): string;
}

interface Props {
  serialize: SerializeFn;
}

export function ShareOverlay({ serialize }: Props) {
  const [open, setOpen] = useState(false);
  const [body, setBody] = useState('');
  const [copied, setCopied] = useState(false);
  // Below the `if (!open) return null` this would be a conditional hook: React
  // counts hooks per render, and the count changed the moment the overlay
  // opened.
  const [gisting, setGisting] = useState(false);

  useEffect(() => {
    function onOpen(): void {
      const { turns } = useChat.getState();
      if (turns.length === 0) {
        toast.info(t('share.empty'));
        return;
      }
      setBody(serialize(turns));
      setCopied(false);
      setOpen(true);
    }
    window.addEventListener('vlm:open-share', onOpen);
    return () => window.removeEventListener('vlm:open-share', onOpen);
  }, [serialize]);

  if (!open) return null;

  const close = (): void => setOpen(false);

  const handleCopy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(body);
      setCopied(true);
      toast.success(t('share.copiedChars', { count: body.length.toLocaleString() }));
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('share.copyFailed'));
    }
  };

  const handleDownload = (): void => {
    const date = new Date().toISOString().slice(0, 10);
    const filename = `vellum-chat-${date}.md`;
    void window.api?.fs?.saveFileDialog(filename, body).catch((err) => {
      toast.error(err instanceof Error ? err.message : t('share.downloadFailed'));
    });
  };

  // Real sharing without a backend: a SECRET gist through the user's own
  // gh CLI auth — unlisted link, deletable on github.com.
  const handleGist = async (): Promise<void> => {
    if (gisting) return;
    setGisting(true);
    try {
      const date = new Date().toISOString().slice(0, 10);
      const url = await window.api.share.createGist(
        body,
        `vellum-chat-${date}.md`,
        'Vellum Code conversation'
      );
      await navigator.clipboard.writeText(url).catch(() => undefined);
      toast.success(t('share.gistDone', { url }));
    } catch (err) {
      toast.error(unwrapIpcError(err));
    } finally {
      setGisting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="vlm-share-title"
      className="fixed inset-0 z-[1200] flex items-center justify-center"
      style={{ background: 'rgba(0,0,0,0.65)', backdropFilter: 'blur(8px) saturate(0.6)' }}
      onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } }}
    >
      <div className="vlm-surface-card vlm-rise flex flex-col" style={{ width: 720, maxWidth: '92vw', maxHeight: '82vh', borderRadius: 12 }}>
        {/* Header */}
        <div className="flex items-center justify-between border-b border-border-faint px-4 py-3">
          <div>
            <h2 id="vlm-share-title" className="font-display text-[13.5px] font-semibold tracking-[-0.01em] text-text-primary">
              {t('share.title')}
            </h2>
            <p className="mt-0.5 text-[11.5px] text-text-tertiary">
              Markdown · {body.length.toLocaleString()} chars · {(body.match(/\n/g)?.length ?? 0) + 1} lines
            </p>
          </div>
          <button
            type="button"
            onClick={close}
            aria-label={t('share.closeAria')}
            className="vlm-focus-ring vlm-soft-icon-btn grid h-7 w-7 place-items-center rounded text-text-tertiary hover:bg-bg-elevated hover:text-text-primary"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Body — scrollable markdown preview, framed like a code surface so
            the document reads as an artifact, not loose text. */}
        <div className="flex-1 overflow-auto p-4">
          <pre className="whitespace-pre-wrap rounded-lg border border-border-faint bg-bg-elevated p-3 font-mono text-[11.5px] leading-snug text-text-secondary">
            {body}
          </pre>
        </div>

        {/* Footer actions */}
        <div className="flex items-center justify-end gap-2 border-t border-border-faint px-4 py-3">
          <button
            type="button"
            onClick={() => void handleGist()}
            disabled={gisting}
            title={t('share.gistTitle')}
            className="vlm-focus-ring vlm-press inline-flex h-8 items-center gap-1.5 rounded-md border border-border px-3 text-[12px] text-text-tertiary transition-colors hover:bg-bg-elevated hover:text-text-primary disabled:opacity-60"
          >
            {gisting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Github className="h-3.5 w-3.5" />}
            {t('share.gist')}
          </button>
          <button
            type="button"
            onClick={handleDownload}
            className="vlm-focus-ring vlm-press inline-flex h-8 items-center gap-1.5 rounded-md border border-border px-3 text-[12px] text-text-tertiary transition-colors hover:bg-bg-elevated hover:text-text-primary"
          >
            <Download className="h-3.5 w-3.5" />
            {t('share.download')}
          </button>
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="vlm-focus-ring vlm-press vlm-cta h-8 px-3 text-[12px]"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 vlm-check-in" />
                {t('common.copied')}
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" />
                {t('share.copy')}
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
