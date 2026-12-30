/**
 * Gives the page's heading focus on the next frame, once a control that had
 * it has gone (a bar's button, Finish review), so focus doesn't fall to the
 * page (ArchivedBanner's way). The heading becomes focusable for this.
 */
export function focusHeading(): void {
  requestAnimationFrame(focusHeadingNow);
}

/** The same at once, for what may open a dialog next: a frame later would take focus from it. */
export function focusHeadingNow(): void {
  const heading = document.querySelector<HTMLElement>("h1");
  if (!heading) return;
  if (!heading.hasAttribute("tabindex")) heading.setAttribute("tabindex", "-1");
  heading.focus({ preventScroll: true });
}
