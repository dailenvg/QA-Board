import type { Post } from "./post";
import { isSafeRoute } from "./protocol";

/**
 * The frame's route for the parent's address bar and pin swaps (S15):
 * reported on load, after `pushState`/`replaceState`, on `popstate` and
 * `hashchange`, once per change. The route is the browser's own serialised
 * path, query and hash (Rev 6: a raw href can fail `isSafeRoute`); one that
 * still isn't safe (`//x` as a path) isn't reported. `ready` goes on
 * DOMContentLoaded, right after the first route; `navigating` on pagehide.
 * `onPage` runs when the page itself changes, not for a jump to a spot on
 * the same page (a hash that doesn't start `#/` or `#!/`, as D16 reads it).
 */

/** The page's route, or null when it isn't one the app would take. */
export function currentRoute(location: Location): string | null {
  const route = `${location.pathname}${location.search}${location.hash}`;
  return isSafeRoute(route) ? route : null;
}

/** The route without a hash that only jumps to a spot on the page. */
function pageOf(route: string): string {
  const hash = route.indexOf("#");
  if (hash === -1 || /^#!?\//.test(route.slice(hash))) return route;
  return route.slice(0, hash);
}

export interface RouteReports {
  /** Checks the route again (after a history call): reports it if it changed. */
  check: () => void;
  current: () => string | null;
}

export function startRouteReports(win: Window, post: Post, onPage: () => void): RouteReports {
  let reported: string | null = null;
  const check = () => {
    const route = currentRoute(win.location);
    if (route === null || route === reported) return;
    const pageChanged = reported !== null && pageOf(route) !== pageOf(reported);
    reported = route;
    post({ type: "route", route });
    if (pageChanged) onPage();
  };
  const ready = () => {
    check();
    post({ type: "ready" });
  };
  if (win.document.readyState === "loading") {
    win.document.addEventListener("DOMContentLoaded", ready, { once: true });
  } else ready();
  win.addEventListener("popstate", check);
  win.addEventListener("hashchange", check);
  win.addEventListener("pagehide", () => post({ type: "navigating" }));
  return { check, current: () => currentRoute(win.location) };
}
