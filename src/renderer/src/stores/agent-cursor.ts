import { create } from 'zustand';

/**
 * Where the agent just touched the page the user is looking at.
 *
 * The browser tool acts through `executeJavaScript` inside the guest, so a
 * click leaves no trace: a menu opens, a field fills, and nothing says who did
 * it or where. The transcript row says `browser` and the page simply changes
 * (user call 2026-09-14). This store carries the point so the panel can show a
 * soft pointer travelling to it and landing.
 *
 * Coordinates are the GUEST's viewport pixels, with the guest's own viewport
 * size alongside them: the overlay lives in this window and must scale, or a
 * zoomed page would put the pointer somewhere the click never happened.
 */
export type AgentCursorPhase = 'move' | 'click' | 'type';

export interface AgentCursorPoint {
  x: number;
  y: number;
  /** The guest viewport the coordinates were measured in. */
  vw: number;
  vh: number;
  phase: AgentCursorPhase;
  /** Bumped on every show so a repeat of the same point still animates. */
  nonce: number;
}

interface AgentCursorState {
  point: AgentCursorPoint | null;
  show(p: Omit<AgentCursorPoint, 'nonce'>): void;
  hide(): void;
}

export const useAgentCursor = create<AgentCursorState>((set, get) => ({
  point: null,
  show(p) {
    set({ point: { ...p, nonce: (get().point?.nonce ?? 0) + 1 } });
  },
  hide() {
    set({ point: null });
  }
}));

/** How long the pointer travels before the action fires. Long enough to be
 *  seen as movement, short enough that it is not a delay anyone waits on. */
export const CURSOR_TRAVEL_MS = 220;
/** How long it stays after the last action before fading out. */
export const CURSOR_LINGER_MS = 1800;
