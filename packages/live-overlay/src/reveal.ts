import { resolveSelector } from "@pinpoint/widget/core";
import { scrollBehavior } from "./motion";
import type { LiveAnchor } from "./protocol";

/**
 * `reveal {id}`: scrolls the pin's element into the middle of the view, so
 * selecting a comment card shows its pin (U7). False when the element is
 * gone; the parent then shows the comment's note instead.
 */
export function revealAnchor(win: Window, anchor: LiveAnchor): boolean {
  const element = resolveSelector(anchor.selector, win.document);
  if (!element) return false;
  element.scrollIntoView({ block: "center", inline: "nearest", behavior: scrollBehavior(win) });
  return true;
}
