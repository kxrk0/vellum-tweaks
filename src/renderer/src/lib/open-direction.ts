/**
 * Which way a menu should open from its trigger: down when there is room
 * beneath it, up when the trigger sits near the bottom of the window (the
 * composer in a conversation). One rule for the project switch and the
 * branch menu, so the two never open in different directions.
 */
export const MENU_ROOM_PX = 320;

export function opensDown(trigger: HTMLElement | null): boolean {
  if (!trigger || typeof window === 'undefined') return false;
  const rect = trigger.getBoundingClientRect();
  return window.innerHeight - rect.bottom >= MENU_ROOM_PX;
}
