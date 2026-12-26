import { useEffect } from "react";

/** How many layers hold the page still, and what its overflow was before the first. */
let locks = 0;
let before = "";

/**
 * Stops the page behind a modal layer from scrolling; the returned function lets it go. Counted,
 * so layers can close in any order (a menu's sheet leaving as its dialog opens) and the page
 * scrolls again only once the last has gone.
 */
export function lockScroll(): () => void {
  if (locks === 0) {
    before = document.body.style.overflow;
    document.body.style.overflow = "hidden";
  }
  locks += 1;
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    locks -= 1;
    if (locks === 0) document.body.style.overflow = before;
  };
}

/** `lockScroll` while `active`. */
export function useScrollLock(active: boolean): void {
  useEffect(() => (active ? lockScroll() : undefined), [active]);
}
