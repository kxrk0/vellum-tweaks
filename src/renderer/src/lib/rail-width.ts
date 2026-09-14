/**
 * How wide the rail may actually be, right now.
 *
 * The rail stored one absolute pixel width and honoured it whatever the window
 * was doing. A 700px rail is comfortable on a maximized 1920px screen and
 * ruinous on a restored 1350px one: sidebar 240 + rail 700 leaves the centre
 * column 410px, and at that width the composer's controls stack, the welcome
 * headline breaks mid-phrase and the terminal stage wraps its prompt every
 * four words (user screenshots 2026-09-13).
 *
 * The fix is not a smaller ceiling — the wide rail is right when there is room
 * for it. It is that the ceiling belongs to the WINDOW. The user's preference
 * is kept as written and merely clamped for display, so maximizing restores
 * the width they chose without them having to drag it back.
 */

/**
 * Roomy ceiling — the Browser tab wants real width to render a site legibly.
 *
 * Measured on the window that prompted this (1920, sidebar open, 2026-09-14):
 * the pane left of the rail was 942px wide holding a 640px column, so 151px of
 * empty column sat between the composer and the rail — and the rail could not
 * take it, because at 738 it was already at this ceiling. Raising it by ten
 * more would have moved the wall ten pixels and left the other hundred and
 * forty.
 *
 * 834 leaves a maximized 1920 window an 846px centre pane — the chat column
 * plus a hair, which is where the user settled it (2026-09-14, walked down
 * from 860 in three passes). The gap closes at the wall. It is a CEILING, not
 * a default — the stored width still decides, and on any smaller window
 * CENTER_MIN binds long before this does.
 */
export const RAIL_MAX = 834;
/** The width the drag handle will not go below on a roomy window. */
export const RAIL_MIN = 280;
/**
 * The narrowest the rail is allowed to become when the window forces it. Below
 * this the tabs stop fitting their labels and the panel is worse than the
 * collapsed strip.
 */
export const RAIL_FLOOR = 240;
/**
 * What the centre column must keep. The reply column is 720px at full size;
 * 560 is where the composer still holds its controls on one row and the
 * welcome headline still breaks at a phrase.
 */
export const CENTER_MIN = 560;
/** The sidebar's fixed width, mirrored from .vlm-hub-sidebar. */
export const SIDEBAR_W = 240;
/**
 * The most of the non-sidebar width the rail may claim.
 *
 * `available - CENTER_MIN` alone is a floor rule: it lets the rail take every
 * pixel above 560, and a share keeps the proportion sane at small sizes.
 *
 * Raised from 0.45 to 0.62 on 2026-09-14. At 0.45 the share, not the ceiling,
 * was what stopped a maximized window's rail, so raising RAIL_MAX did nothing
 * and the gap beside the composer stayed. The trade-off is named rather than
 * hidden: above roughly 1500px the rail may now be dragged wider than the
 * conversation. That is the user's drag to make, the conversation still keeps
 * CENTER_MIN whatever happens, and the Browser tab showing a real site at a
 * real width is what the width is for.
 */
export const RAIL_SHARE = 0.62;

/**
 * The largest width the rail may take in a window this wide. Never below
 * RAIL_FLOOR: a window too narrow for both is a window where something has to
 * give, and shrinking the rail past legibility helps nobody — the user can
 * collapse it to the strip.
 */
export function maxRailWidth(windowWidth: number, sidebarOpen: boolean): number {
  const available = windowWidth - (sidebarOpen ? SIDEBAR_W : 0);
  return Math.max(
    RAIL_FLOOR,
    Math.min(RAIL_MAX, available - CENTER_MIN, Math.floor(available * RAIL_SHARE))
  );
}

/**
 * The width to actually render: the stored preference, clamped to what fits.
 * The stored value is not rewritten, so widening the window brings it back.
 */
export function effectiveRailWidth(
  stored: number,
  windowWidth: number,
  sidebarOpen: boolean
): number {
  const max = maxRailWidth(windowWidth, sidebarOpen);
  return Math.max(Math.min(RAIL_FLOOR, max), Math.min(stored, max));
}
