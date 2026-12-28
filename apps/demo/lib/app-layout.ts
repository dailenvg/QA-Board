/**
 * A touch tablet held sideways, up to the largest iPad Pro (1366px): its primary pointer is a
 * finger and nothing hovers. A laptop's window this wide has a mouse, so it never matches.
 */
export const TOUCH_TABLET_QUERY = "(max-width: 90rem) and (pointer: coarse) and (hover: none)";

/**
 * A touch screen of any size with no mouse or trackpad, so most likely an on-screen keyboard: hints
 * for a real one's keys stay off it. A touchscreen laptop, whose first pointer is fine, never matches.
 */
export const TOUCH_ONLY_QUERY = "(pointer: coarse) and (hover: none)";

/**
 * A phone held sideways: a touch screen with no height to spare. In px, so a tablet with large
 * text isn't one, and never as narrow as a phone held upright, whose keyboard can leave its page
 * wider than it's tall. A short window with a mouse never matches. Keep in step with the
 * `sideways-phone` variant (globals.css).
 */
export const SIDEWAYS_PHONE_QUERY =
  "(min-width: 560px) and (max-width: 960px) and (max-height: 500px) and (pointer: coarse) and (hover: none)";

/**
 * The `desktop` variant's query (globals.css): the sidebar beside the page. Everything else, the
 * `app` variant, gets the header on top and the bar at the bottom. Keep them in step.
 */
export const DESKTOP_LAYOUT_QUERY = `(min-width: 64rem) and (not (${TOUCH_TABLET_QUERY}))`;
