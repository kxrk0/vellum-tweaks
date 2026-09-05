import type { CSSProperties } from 'react';

/**
 * Where a menu anchored to a trigger should sit. The composer's card clips
 * its overflow, so a menu inside it cannot open past the card's edge; the
 * menus render at the document root instead, fixed beside their trigger —
 * down when there is room beneath it, up when the trigger sits near the
 * bottom of the window (the composer in a conversation). One rule for the
 * project switch and the branch menu, so the two never disagree.
 */
export const MENU_ROOM_PX = 320;
const EDGE_PX = 8;

export function opensDown(trigger: HTMLElement | null): boolean {
  if (!trigger || typeof window === 'undefined') return false;
  const rect = trigger.getBoundingClientRect();
  return window.innerHeight - rect.bottom >= MENU_ROOM_PX;
}

export function anchoredMenuStyle(trigger: HTMLElement | null, width: number): CSSProperties {
  if (!trigger || typeof window === 'undefined') return { position: 'fixed', width };
  const rect = trigger.getBoundingClientRect();
  const left = Math.max(EDGE_PX, Math.min(rect.left, window.innerWidth - width - EDGE_PX));
  return opensDown(trigger)
    ? { position: 'fixed', width, left, top: rect.bottom + EDGE_PX }
    : { position: 'fixed', width, left, bottom: window.innerHeight - rect.top + EDGE_PX };
}
