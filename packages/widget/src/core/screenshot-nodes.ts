/**
 * Which of a page's nodes its screenshot copies: what's on screen, not the whole page. A long
 * store page has thousands of elements below the fold, and copying each one's styles is most of
 * a capture's time.
 */

/**
 * Never copied. The copy renders without scripts, so a `noscript` would show its code as text;
 * and a `source` would have its `picture` load a file the copy can't reach, and show nothing.
 */
const LEFT_OUT = new Set(["NOSCRIPT", "SCRIPT", "TEMPLATE", "SOURCE"]);

/** The parent a node is drawn in: its slot's, or its shadow root's host, before its own. */
export function drawnParent(node: Node): Element | null {
  const { assignedSlot } = node as Element | Text;
  if (assignedSlot) return assignedSlot;
  const parent = node.parentNode;
  return parent instanceof ShadowRoot ? parent.host : (parent as Element | null);
}

/** The nodes drawn inside an element, in the order html-to-image copies them. */
export function drawnChildren(element: Element): Node[] {
  if (element instanceof HTMLSlotElement) return element.assignedNodes();
  return Array.from((element.shadowRoot ?? element).childNodes);
}

function isOnScreen(element: Element): boolean {
  const { left, top, right, bottom } = element.getBoundingClientRect();
  return (
    right > left &&
    bottom > top &&
    right > 0 &&
    bottom > 0 &&
    left < window.innerWidth &&
    top < window.innerHeight
  );
}

/**
 * Whether an off-screen element is copied with its contents all the same: text whose box is only
 * as big as its words (left empty, it would let the lines on screen move up), and a select's
 * options, which have no box of their own.
 */
function needsContents(element: Element): boolean {
  if (element.closest("select")) return true;
  const { display } = getComputedStyle(element);
  return display === "inline" || display === "contents";
}

/** Whether a canvas or a video's frame can be read: one from another site can't, and fails the copy. */
function isReadable(element: HTMLCanvasElement | HTMLVideoElement): boolean {
  if (element instanceof HTMLVideoElement && !element.currentSrc) return element.poster !== "";
  const probe = document.createElement("canvas");
  probe.width = probe.height = 1;
  try {
    probe.getContext("2d")?.drawImage(element, 0, 0, 1, 1);
    probe.toDataURL();
    return true;
  } catch {
    return false;
  }
}

/** The SVGs an element's copy brings: itself, or those in a frame of the page's own site. */
export function svgsIn(element: Element): Element[] {
  if (element instanceof SVGSVGElement) return [element];
  if (!(element instanceof HTMLIFrameElement)) return [];
  return Array.from(element.contentDocument?.querySelectorAll("svg") ?? []);
}

/**
 * Has an SVG's copies link to icons as `href`, until the function returned is called.
 * html-to-image takes the older `xlink:href` for a selector, and the whole capture fails on a link
 * to another file. The copy can't show that icon, but keeps its room.
 */
export function linkIconsByHref(svg: Element): () => void {
  svg.cloneNode = (deep) => {
    const copy = Node.prototype.cloneNode.call(svg, deep) as Element;
    for (const use of copy.querySelectorAll("use")) {
      const link = use.getAttribute("xlink:href");
      if (link && !use.hasAttribute("href")) use.setAttribute("href", link);
      use.removeAttribute("xlink:href");
    }
    return copy;
  };
  return () => {
    delete (svg as Partial<Element>).cloneNode;
  };
}

/** Every element on screen, and all the elements each one is drawn in. */
function elementsOnScreen(root: Element, isLeftOut: (node: Node) => boolean): Set<Node> {
  const shown = new Set<Node>([root]);
  const visit = (element: Element) => {
    if (isOnScreen(element)) {
      for (let at: Element | null = element; at && !shown.has(at); at = drawnParent(at)) {
        shown.add(at);
      }
    }
    // html-to-image copies an SVG whole, never asking about what's in it.
    if (element instanceof SVGElement) return;
    for (const child of drawnChildren(element)) {
      if (child instanceof Element && !isLeftOut(child)) visit(child);
    }
  };
  visit(root);
  return shown;
}

/**
 * The capture's filter for `root`'s page, without `exclude`: what's on screen with its ancestors,
 * and those ancestors' other children as empty boxes, so nothing on screen moves.
 */
export function createNodeFilter(
  root: Element,
  exclude: ReadonlySet<Node>,
): (node: Node) => boolean {
  const isLeftOut = (node: Node) => exclude.has(node) || LEFT_OUT.has(node.nodeName.toUpperCase());
  const shown = elementsOnScreen(root, isLeftOut);
  return (node) => {
    if (isLeftOut(node)) return false;
    // A frame of the page's own site: html-to-image copies its page, which has a screen of its own.
    if (node.ownerDocument !== root.ownerDocument) return true;
    if (!shown.has(node)) {
      const parent = drawnParent(node);
      if (parent && !shown.has(parent)) return false;
      if (node instanceof HTMLCanvasElement || node instanceof HTMLVideoElement) return false;
      if (node instanceof Element && needsContents(node)) shown.add(node);
      return true;
    }
    if (node instanceof HTMLCanvasElement || node instanceof HTMLVideoElement) {
      return isReadable(node);
    }
    return true;
  };
}

/** The root of the copy, in the image it's drawn as. */
export const COPY_ROOT = "foreignObject>:first-child";

/**
 * Calls `visit` with every element of `root`'s page that `filter` leaves in the copy, and the
 * selector of its place there: html-to-image takes a stylesheet, but no change to one copy.
 */
export function eachCopied(
  root: Element,
  filter: (node: Node) => boolean,
  visit: (element: Element, path: string) => void,
): void {
  const walk = (element: Element, path: string) => {
    visit(element, path);
    // An SVG is copied whole, as it is.
    if (element instanceof SVGElement) return;
    // The stylesheet is the root's first child in the copy.
    let place = element === root ? 1 : 0;
    for (const child of drawnChildren(element)) {
      if (child instanceof Element && filter(child)) {
        place += 1;
        walk(child, `${path}>:nth-child(${place})`);
      }
    }
  };
  walk(root, COPY_ROOT);
}
