/**
 * The live frame's new tabs (M10, D35). The frame's sandbox has no
 * `allow-popups`, so a page's `_blank` link or `window.open` can't open
 * anything itself: the overlay (or an interstitial's Open in new tab) asks
 * the viewer with `open {url}`, and the viewer opens the site's real address
 * here, after checking it. Never a ticket host: that would hand the session
 * to a tab outside the viewer's frame.
 */

/** What opening a tab needs of `window`; a parameter so tests can stand in for it. */
export interface TabOpener {
  open: (url: string, target: string, features: string) => unknown;
  /** The person's click or key is still fresh (`navigator.userActivation.isActive`). */
  activated: () => boolean;
}

/** A host as it compares: lowercase, without the trailing dot a fully qualified name may carry. */
function bareHost(host: string): string {
  return host.toLowerCase().replace(/\.+$/, "");
}

/** Whether `host` is the live domain or under it (a ticket host, `t<label>.<live domain>`). */
function isLiveHost(host: string, liveDomain: string): boolean {
  const bare = bareHost(host);
  const domain = bareHost(liveDomain);
  return bare === domain || bare.endsWith(`.${domain}`);
}

/**
 * The address to open, or null when it can't be: not http(s), unparseable,
 * or on the live domain (`liveDomain`, its host, with any port left off).
 */
export function externalUrl(url: string, liveDomain: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  if (isLiveHost(parsed.hostname, liveDomain)) return null;
  return parsed.href;
}

/**
 * Opens `url` in a new tab without an opener or a referrer, once per click
 * or key press: a page that asks again and again without the person doing
 * anything opens nothing. True when a tab was asked for. Accepted residual
 * (D35): a page can spend one fresh activation, a browser-granted one after a
 * navigation included, on one tab, only ever to an outside http(s) address.
 */
export function openExternal(url: string, liveDomain: string, opener: TabOpener): boolean {
  const target = externalUrl(url, liveDomain);
  if (!target || !opener.activated()) return false;
  opener.open(target, "_blank", "noopener,noreferrer");
  return true;
}

/** The browser's own opener. Opening a tab uses up the activation, so a second ask waits for the next click. */
export function browserOpener(): TabOpener {
  return {
    open: (url, target, features) => window.open(url, target, features),
    activated: () => navigator.userActivation?.isActive ?? false,
  };
}
