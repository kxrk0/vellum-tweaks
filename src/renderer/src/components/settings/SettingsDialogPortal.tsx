import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

/**
 * Renders a settings dialog into the settings MODAL, not into the tab that
 * opened it.
 *
 * Every tab root is `relative` (they position their own empty states and
 * menus), so an `absolute inset-0` backdrop stopped at the tab's box: the
 * blur covered the content pane and cut off square at the rail, leaving the
 * left column sharp and undimmed beside a dimmed form (user screenshot
 * 2026-09-13). Portalling to `.vlm-settings-modal` — which is already
 * `position: relative` — puts the backdrop over the whole window including
 * the rail, and no further: the app behind the settings modal is already
 * dimmed by the modal's own scrim and does not want a second one.
 *
 * Falls back to `document.body` if the modal is not in the tree, which is the
 * case in tests and would otherwise drop the dialog entirely.
 */
export function SettingsDialogPortal({ children }: { children: React.ReactNode }) {
  const [host, setHost] = useState<Element | null>(null);

  // After mount: the modal is a sibling render, so it is only queryable once
  // the first paint has happened.
  useEffect(() => {
    setHost(document.querySelector('.vlm-settings-modal') ?? document.body);
  }, []);

  if (!host) return null;
  return createPortal(children, host);
}
