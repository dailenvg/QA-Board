/**
 * The app's pin tokens (apps/demo/app/globals.css), copied for the markers the overlay draws
 * (D14): the same in both themes, as pins sit on any page. A test in the app checks they
 * still match.
 */
export const PIN_TOKENS = {
  band: "#18181b",
  halo: "#ffffff",
  highlight: "#deff5b",
  focus: "#0c54cc",
  /** A ghost's fill and number: `--card` and `--ink` in the light theme. */
  ghostFill: "#ffffff",
  ghostInk: "#18181b",
} as const;
