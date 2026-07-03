/**
 * HTML/SVG preview event bus — mirrors file-peek.ts. Any surface (FilePeek
 * header, write-tool cards) can request a rendered preview of markup the
 * agent produced; HtmlPreviewOverlay listens at the app root.
 *
 * Security: the overlay renders into an <iframe sandbox=""> — no scripts,
 * no same-origin access, no top-navigation, no forms. Static markup and CSS
 * render; anything active is inert. This is a *look*, not a dev server.
 */

export const HTML_PREVIEW_EVENT = 'vlm:preview-html';

export interface HtmlPreviewRequest {
  /** Markup to render (full document or fragment — srcdoc accepts both). */
  html: string;
  /** Label shown in the overlay header (usually the file path). */
  title: string;
}

const PREVIEWABLE_EXT = /\.(html?|svg)$/i;

export function isPreviewablePath(path: string): boolean {
  return PREVIEWABLE_EXT.test(path);
}

export function previewHtml(html: string, title: string): void {
  window.dispatchEvent(
    new CustomEvent<HtmlPreviewRequest>(HTML_PREVIEW_EVENT, { detail: { html, title } })
  );
}
