import { useEffect } from 'react';

/**
 * One focus trap for every dialog in the window.
 *
 * Nineteen panels in this renderer carry `role="dialog"`, most of them with
 * `aria-modal="true"`, and not one of them trapped focus. `aria-modal` is a
 * promise to assistive technology that the rest of the page is inert; without
 * a trap the promise is false, and Tab walks out of the dialog into the
 * content it is covering.
 *
 * `hooks/useDialogFocus.ts` was written for this and imported by nothing.
 * Wiring it into nineteen components would be nineteen chances to forget the
 * twentieth, and every one of them builds its own portal and backdrop, so
 * there is no shared shell to put it in. This watches the DOCUMENT instead:
 * whatever `[role="dialog"]` is last in the tree is the one on top, focus goes
 * into it when it appears, Tab cycles inside it, and closing hands focus back
 * to whatever had it.
 *
 * Last-in-the-tree stands in for topmost because these panels are portalled to
 * `document.body` as they open, so the newest is last. A dialog that renders
 * in place, inside another, is still the deeper node and still wins.
 */

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** The dialog on top, or null when none is open. */
function topDialog(): HTMLElement | null {
  const all = document.querySelectorAll<HTMLElement>('[role="dialog"]');
  return all.length > 0 ? all[all.length - 1]! : null;
}

/** Controls a keyboard user can actually reach, in order. */
function focusablesIn(panel: HTMLElement): HTMLElement[] {
  return Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => el.offsetParent !== null
  );
}

/**
 * Only ever called when the top dialog CHANGED, or when Tab landed in a panel
 * with nothing to focus — so there is no `already inside` case to guard. A
 * guard that changes no outcome is decoration.
 */
function moveInto(panel: HTMLElement): void {
  const first = focusablesIn(panel)[0];
  if (first) {
    first.focus();
    return;
  }
  // Nothing to land on: hold the panel itself so Tab has somewhere to return
  // to, rather than leaving focus on the page behind.
  if (!panel.hasAttribute('tabindex')) panel.setAttribute('tabindex', '-1');
  panel.focus();
}

export function DialogFocusGuard(): null {
  useEffect(() => {
    let current: HTMLElement | null = null;
    let restore: HTMLElement | null = null;

    const sync = (): void => {
      const top = topDialog();
      if (top === current) return;
      if (!current && top) {
        // First dialog of a stack: remember where the user was.
        restore = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      }
      current = top;
      if (top) {
        moveInto(top);
      } else if (restore) {
        restore.focus();
        restore = null;
      }
    };

    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Tab') return;
      const panel = topDialog();
      if (!panel) return;
      const list = focusablesIn(panel);
      if (list.length === 0) {
        e.preventDefault();
        moveInto(panel);
        return;
      }
      const first = list[0]!;
      const last = list[list.length - 1]!;
      const active = document.activeElement;
      const outside = !panel.contains(active);
      if (e.shiftKey) {
        if (outside || active === first || active === panel) {
          e.preventDefault();
          last.focus();
        }
      } else if (outside || active === last) {
        e.preventDefault();
        first.focus();
      }
    };

    const observer = new MutationObserver(sync);
    observer.observe(document.body, { childList: true, subtree: true });
    window.addEventListener('keydown', onKey, true);
    sync();

    return () => {
      observer.disconnect();
      window.removeEventListener('keydown', onKey, true);
    };
  }, []);

  return null;
}
