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

/** Roomy ceiling — the Browser tab wants real width to render a site legibly. */
export const RAIL_MAX = 720;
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
 * pixel above 560 and hands a restored 1450px window a 650px rail against a
 * 560px conversation — the panel beside the chat became the wider of the two
 * (user screenshot 2026-09-13). A share keeps the proportion right at every
 * size, and at 1920 it still clears RAIL_MAX so a maximized window loses
 * nothing.
 */
export const RAIL_SHARE = 0.45;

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
