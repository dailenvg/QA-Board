/**
 * A touch tablet held sideways, up to the largest iPad Pro (1366px): its primary pointer is a
 * finger and nothing hovers. A laptop's window this wide has a mouse, so it never matches.
 */
export const TOUCH_TABLET_QUERY = "(max-width: 90rem) and (pointer: coarse) and (hover: none)";

/**
 * The `desktop` variant's query (globals.css): the sidebar beside the page. Everything else, the
 * `app` variant, gets the header on top and the bar at the bottom. Keep them in step.
 */
export const DESKTOP_LAYOUT_QUERY = `(min-width: 64rem) and (not (${TOUCH_TABLET_QUERY}))`;
