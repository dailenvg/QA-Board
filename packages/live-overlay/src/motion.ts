/**
 * The overlay's motion: CSS transitions in its shadow DOM, since it runs
 * inside the client's page and can't load Framer Motion. That's the recorded
 * deviation D42 (S14). The numbers are lib/motion's (`duration.micro`,
 * `ease.out`, `staggerStep`), copied; a test in the app checks they still match. Reduced
 * motion turns every transition off and makes scrolling instant.
 */
export const OVERLAY_MOTION = {
  microMs: 180,
  easeOut: [0.22, 1, 0.36, 1],
  /** Between markers coming in together (`staggerStep`). */
  staggerMs: 60,
} as const;

export function prefersReducedMotion(win: Window): boolean {
  return typeof win.matchMedia === "function"
    ? win.matchMedia("(prefers-reduced-motion: reduce)").matches
    : false;
}

/** A CSS `transition` for `properties` at micro speed, or `none` under reduced motion. */
export function microTransition(win: Window, properties: string[]): string {
  if (prefersReducedMotion(win)) return "none";
  const easing = `cubic-bezier(${OVERLAY_MOTION.easeOut.join(",")})`;
  return properties.map((name) => `${name} ${OVERLAY_MOTION.microMs}ms ${easing}`).join(",");
}

export function scrollBehavior(win: Window): ScrollBehavior {
  return prefersReducedMotion(win) ? "auto" : "smooth";
}
