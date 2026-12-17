import { interceptForms } from "./forms";
import { hostKey, isOnDomain, isSameOrigin } from "./hosts";
import type { Post } from "./post";
import { LIMITS } from "./protocol";
import { domString, nativeMethod, replaceMethod } from "./shim/lock";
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

/** The link a click is on, if any: `<a href>` or `<area href>`, through shadow roots. */
function linkOf(event: Event): HTMLAnchorElement | HTMLAreaElement | null {
  for (const node of event.composedPath()) {
    const element = node as Element;
    if (element.nodeType !== 1) continue;
    if (
      (element.localName === "a" || element.localName === "area") &&
      element.hasAttribute("href")
    ) {
      return element as HTMLAnchorElement | HTMLAreaElement;
    }
  }
  return null;
}

function opensNewTab(win: Window, event: MouseEvent, link: HTMLAnchorElement | HTMLAreaElement) {
  if (event.type === "auxclick") return event.button === 1;
  if (event.ctrlKey || event.metaKey || event.shiftKey) return true;
  return opensNewContext(win, effectiveTarget(win, link.getAttribute("target")));
}

function interceptLinks(win: Window, openTab: OpenTab): void {
  const onClick = (event: MouseEvent) => {
    const link = linkOf(event);
    if (!link || !opensNewTab(win, event, link)) return;
    if (EXTERNAL_SCHEMES.has(link.protocol)) return;
    event.preventDefault();
    openTab(link.href);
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
  interceptLinks(win, openTab);
  interceptWindowOpen(win, openTab, upstreamOrigin);
  interceptForms(win, openTab);
}
