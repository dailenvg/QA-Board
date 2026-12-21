import { interceptForms } from "./forms";
import { hostKey, isOnDomain, isSameOrigin } from "./hosts";
import type { Post } from "./post";
import { LIMITS } from "./protocol";
import { domString, nativeAccessor, nativeMethod, replaceMethod } from "./shim/lock";
import { rewriteInput } from "./shim/upstream-url";
import { effectiveTarget, isSelf, opensNewContext } from "./targets";

/**
 * New tabs (M10, D35, §4.13). A link the page opens in a new tab (its
 * target, or a modifier or middle click) and every `window.open` go to the
 * parent as `open {url}` instead, with the site's own URLs mapped back to
 * the site's real origin. The parent checks the URL and opens it with
 * `noopener,noreferrer`. The ticket host, or any other host on the live
 * domain, is never opened: a ticket in a tab's address bar could be copied
 * and shared. `window.open` answers null, as it does when a browser blocks
 * a popup; `window.open(url, "_self")` still navigates the frame. Nothing
 * here needs the frame to be allowed popups. Forms: see forms.ts.
 */

/** Schemes the system hands to another app (a mail client, the phone), which never open the ticket host. */
const EXTERNAL_SCHEMES = new Set(["mailto:", "tel:", "sms:"]);

/** Opens `href` in a new tab through the parent, when `newTabUrl` allows it. */
type OpenTab = (href: string) => void;

/**
 * Where a new tab should go: the site's real URL for one of the ticket
 * host's own, the URL itself for anywhere else on the web, or null for
 * anything that isn't http(s), is too long, or is on the live domain.
 */
export function newTabUrl(href: string, location: Location, upstreamOrigin: string): string | null {
  let url: URL;
  try {
    url = new URL(href, location.href);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (isSameOrigin(url, location)) {
    url = new URL(`${url.pathname}${url.search}${url.hash}`, upstreamOrigin);
  } else {
    const ticketHost = hostKey(location.hostname);
    const liveDomain = ticketHost.slice(ticketHost.indexOf(".") + 1);
    if (isOnDomain(url.hostname, liveDomain)) return null;
  }
  return url.href.length <= LIMITS.urlLength ? url.href : null;
}

/**
 * How links are read: the DOM's own `getAttribute`, `hasAttribute` and `baseURI`, kept at boot
 * before any of the site's scripts run, as forms.ts reads its attributes. A page that replaces
 * them later (or shadows them on an element) can't make a new-tab link read as one that stays
 * in the frame, or point it somewhere other than what the browser would follow.
 */
interface LinkReader {
  attribute: (element: Element, name: string) => string | null;
  has: (element: Element, name: string) => boolean;
  /** A node's document base URL, as the browser resolves its links against. */
  baseUri: (node: Node) => string;
}

function linkReader(win: Window & typeof globalThis): LinkReader | null {
  const getAttribute = nativeMethod(win.Element.prototype, "getAttribute");
  const hasAttribute = nativeMethod(win.Element.prototype, "hasAttribute");
  const baseURI = nativeAccessor(win.Node.prototype, "baseURI").get;
  if (!getAttribute || !hasAttribute || !baseURI) return null;
  return {
    attribute: (element, name) => getAttribute.call(element, name) as string | null,
    has: (element, name) => hasAttribute.call(element, name) === true,
    baseUri: (node) => String(baseURI.call(node)),
  };
}

/** The link a click is on, if any: `<a href>` or `<area href>`, through shadow roots. */
function linkOf(event: Event, read: LinkReader): Element | null {
  for (const node of event.composedPath()) {
    const element = node as Element;
    if (element.nodeType !== 1) continue;
    if ((element.localName === "a" || element.localName === "area") && read.has(element, "href")) {
      return element;
    }
  }
  return null;
}

function opensNewTab(win: Window, event: MouseEvent, link: Element, read: LinkReader) {
  if (event.type === "auxclick") return event.button === 1;
  if (event.ctrlKey || event.metaKey || event.shiftKey) return true;
  return opensNewContext(win, effectiveTarget(win, read.attribute(link, "target"), read.attribute));
}

/** The link's address as the browser resolves it; null when it doesn't parse. */
function hrefOf(link: Element, read: LinkReader): URL | null {
  try {
    return new URL(read.attribute(link, "href") ?? "", read.baseUri(link));
  } catch {
    return null;
  }
}

function interceptLinks(win: Window, openTab: OpenTab, read: LinkReader): void {
  const onClick = (event: MouseEvent) => {
    const link = linkOf(event, read);
    if (!link || !opensNewTab(win, event, link, read)) return;
    const href = hrefOf(link, read);
    if (href && EXTERNAL_SCHEMES.has(href.protocol)) return;
    event.preventDefault();
    if (href) openTab(href.href);
  };
  win.addEventListener("click", onClick, { capture: true });
  win.addEventListener("auxclick", onClick, { capture: true });
}

/**
 * `window.open`: `_self` (exactly as the browser matches it) navigates the
 * frame, with the literal keyword passed on; anything else goes to the
 * parent. Each argument is read once, so a value can't change between the
 * check and the call.
 */
function interceptWindowOpen(win: Window, openTab: OpenTab, upstreamOrigin: string): void {
  const nativeOpen = nativeMethod(win, "open");
  if (!nativeOpen) return;
  replaceMethod(win, "open", function (url?: string | URL, target?: string, features?: string) {
    const href = url === undefined ? "" : domString(url);
    if (target !== undefined && isSelf(domString(target))) {
      const sameFrame = rewriteInput(href, upstreamOrigin, win.document.baseURI);
      const options = features === undefined ? undefined : domString(features);
      return nativeOpen.call(win, sameFrame, "_self", options) as Window | null;
    }
    if (href !== "") openTab(href);
    return null;
  });
}

export function interceptNewTabs(
  win: Window & typeof globalThis,
  post: Post,
  upstreamOrigin: string,
): void {
  const openTab: OpenTab = (href) => {
    const url = newTabUrl(href, win.location, upstreamOrigin);
    if (url) post({ type: "open", url });
  };
  const read = linkReader(win);
  if (read) interceptLinks(win, openTab, read);
  interceptWindowOpen(win, openTab, upstreamOrigin);
  interceptForms(win, openTab);
}
