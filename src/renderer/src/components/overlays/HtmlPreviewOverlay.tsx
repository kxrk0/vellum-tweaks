import { useCallback, useEffect, useRef, useState } from 'react';
import { X, Globe } from 'lucide-react';
import { useRegisterOverlay } from '@/stores/overlay-stack';
import { HTML_PREVIEW_EVENT, type HtmlPreviewRequest } from '@/lib/html-preview';
import { useT } from '@/i18n';
import { useDialogFocus } from '@/hooks/useDialogFocus';

/**
 * HtmlPreviewOverlay — renders agent-produced HTML/SVG in a fully sandboxed
 * iframe (sandbox="" : no scripts, no same-origin, no navigation, no forms).
 * The point is seeing the MARKUP the model wrote as pixels instead of source;
 * interactive apps need a real dev server, not this overlay.
 *
 * Opens on the vlm:preview-html event; Esc or backdrop click closes.
 */
export function HtmlPreviewOverlay() {
  const tt = useT();
  const [req, setReq] = useState<HtmlPreviewRequest | null>(null);
  const open = req !== null;
  const panelRef = useRef<HTMLDivElement | null>(null);
  useRegisterOverlay('html-preview', open);
  useDialogFocus(open, panelRef);

  const close = useCallback(() => setReq(null), []);

  useEffect(() => {
    function onPreview(e: Event): void {
      setReq((e as CustomEvent<HtmlPreviewRequest>).detail);
    }
    window.addEventListener(HTML_PREVIEW_EVENT, onPreview);
    return () => window.removeEventListener(HTML_PREVIEW_EVENT, onPreview);
  }, []);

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

  if (!req) return null;

  return (
    <div className="vlm-filepeek-backdrop" onMouseDown={close} role="presentation">
      <div
        ref={panelRef}
        className="vlm-filepeek-panel vlm-htmlpreview-panel"
        role="dialog"
        aria-modal="true"
        aria-label={tt('htmlPreview.ariaLabel', { title: req.title })}
        tabIndex={-1}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="vlm-filepeek-header">
          <Globe size={13} strokeWidth={1.75} className="vlm-filepeek-icon" />
          <span className="vlm-filepeek-path" title={req.title}>{req.title}</span>
          <span className="vlm-filepeek-window">{tt('htmlPreview.badge')}</span>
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
        <iframe
          className="vlm-htmlpreview-frame"
          title={tt('htmlPreview.frameTitle', { title: req.title })}
          sandbox=""
          srcDoc={req.html}
        />
      </div>
    </div>
  );
}
