import { useEffect } from 'react';
import { createPortal } from 'react-dom';

/**
 * ImageLightbox — a clicked image, centred on the WINDOW, over a blurred page.
 *
 * Both zoom overlays used `position: fixed; inset: 0` inline in the timeline —
 * and the timeline's virtualiser positions rows with `transform: translateY`,
 * which makes a fixed descendant lay out against the row, not the viewport.
 * The overlay came out boxed to the chat column and pinned to wherever the
 * row happened to sit. A portal to body is the whole fix; the blur is the
 * user's call (2026-09-02).
 */
export function ImageLightbox({
  src,
  alt,
  onClose,
}: {
  src: string;
  alt?: string;
  onClose(): void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return createPortal(
    <div className="vlm-lightbox" role="dialog" aria-modal="true" onClick={onClose}>
      <img src={src} alt={alt ?? ''} className="vlm-lightbox-img" />
    </div>,
    document.body
  );
}
