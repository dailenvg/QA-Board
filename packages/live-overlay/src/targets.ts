import { asciiLower } from "./ascii";

/**
 * Where a link, a form or `window.open` sends its page, read exactly as the
 * browser reads it (HTML "get an element's target" and "the rules for
 * choosing a navigable"). Nothing is trimmed: `" _self"` and `"_self "` are
 * frame names, not the keyword, and with no frame by that name the browser
 * opens a new tab. Keywords match ASCII case-insensitively, nothing more.
 */

/** Targets that stay in this frame (`_parent` and `_top` would leave it upward, which the sandbox refuses). */
const SAME_FRAME = new Set(["_self", "_parent", "_top"]);

/** Reads an attribute: the DOM's own `getAttribute`, kept at boot, where the caller has it. */
export type AttributeReader = (element: Element, name: string) => string | null;

const readAttribute: AttributeReader = (element, name) => element.getAttribute(name);

/**
 * The target an element's own attribute gives (`target`, or a submitter's
 * `formtarget`), else the first `<base target>`, else "". A target with a tab
 * or newline and a `<` is `_blank`, as the spec says (dangling markup).
 */
export function effectiveTarget(
  win: Window,
  own: string | null,
  attribute: AttributeReader = readAttribute,
): string {
  const base = win.document.querySelector("base[target]");
  const target = own ?? (base ? attribute(base, "target") : null) ?? "";
  return /[\t\n\r]/.test(target) && target.indexOf("<") !== -1 ? "_blank" : target;
}

/** A frame's name as the browser matches it: its window's own name when readable, else its attribute. */
function frameName(frame: HTMLIFrameElement): string | null {
  try {
    const own = frame.contentWindow?.name;
    if (typeof own === "string") return own;
  } catch {
    // A cross-origin frame's name can't be read; its attribute is the best guess.
  }
  return frame.getAttribute("name");
}

/** Whether `name` is this window's own name or a frame's of this page. */
function isKnownFrame(win: Window, name: string): boolean {
  if (name === win.name) return true;
  const frames = win.document.querySelectorAll<HTMLIFrameElement>("iframe, frame");
  for (let index = 0; index < frames.length; index += 1) {
    const frame = frames[index];
    if (frame && frameName(frame) === name) return true;
  }
  return false;
}

/** Whether a navigation to `target` (already effective) opens a new browsing context. */
export function opensNewContext(win: Window, target: string): boolean {
  const keyword = asciiLower(target);
  if (target === "" || SAME_FRAME.has(keyword)) return false;
  return keyword === "_blank" || !isKnownFrame(win, target);
}

/** Whether `target` is the `_self` keyword, exactly as the browser matches it. */
export function isSelf(target: string): boolean {
  return asciiLower(target) === "_self";
}
