import { resolveSelector } from "@pinpoint/widget/core";
import { scrollBehavior } from "./motion";
import type { LiveAnchor } from "./protocol";

/**
 * `reveal {id}`: scrolls the pin's element into the middle of the view, so
 * selecting a comment card shows its pin (U7). With `bottomInset`, the
 * bottom of the view is covered (a phone's docked composer), and the element
 * goes to the middle of what's left above it. False when the element is
 * gone; the parent then shows the comment's note instead.
 */
export function revealAnchor(win: Window, anchor: LiveAnchor, bottomInset = 0): boolean {
  const element = resolveSelector(anchor.selector, win.document);
  if (!element) return false;
  const behavior = scrollBehavior(win);
  if (bottomInset <= 0) {
    element.scrollIntoView({ block: "center", inline: "nearest", behavior });
    return true;
  }
  const box = element.getBoundingClientRect();
  const room = Math.max(win.innerHeight - bottomInset, 0);
  win.scrollBy({ top: box.top + box.height / 2 - room / 2, behavior });
  return true;
}
