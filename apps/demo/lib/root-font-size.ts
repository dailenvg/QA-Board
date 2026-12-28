import { useSyncExternalStore } from "react";

/** The page's text size in px (1rem), which the person's own text size setting raises. */
function rootFontSize(): number {
  return parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
}

/** Nothing reports a new text size, so an unseen box 1rem wide does. */
function onRootFontSize(onChange: () => void): () => void {
  const probe = document.createElement("div");
  probe.setAttribute("aria-hidden", "true");
  probe.style.cssText =
    "position: fixed; top: 0; left: 0; width: 1rem; height: 0; visibility: hidden; pointer-events: none;";
  document.body.append(probe);
  const observer = new ResizeObserver(onChange);
  observer.observe(probe);
  return () => {
    observer.disconnect();
    probe.remove();
  };
}

/** 1rem in px, kept current as the text size changes while the page is open. */
export function useRootFontSize(): number {
  return useSyncExternalStore(onRootFontSize, rootFontSize, () => 16);
}
