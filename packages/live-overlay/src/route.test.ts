import { afterEach, describe, expect, it, vi } from "vitest";
import type { OverlayMessage } from "./protocol";
import { currentRoute, startRouteReports } from "./route";
import { openPage, plainEvent, TICKET_ORIGIN, type TestPage } from "./test/page";

let page: TestPage;

afterEach(() => page.close());

function start(path = "/pricing?plan=pro#faq") {
  page = openPage(`${TICKET_ORIGIN}${path}`);
  const posted: OverlayMessage[] = [];
  const onPage = vi.fn();
  const reports = startRouteReports(page.win, (message) => posted.push(message), onPage);
  return { win: page.win, posted, onPage, reports };
}

describe("route reports (S15)", () => {
  it("reports the route, then ready", () => {
    const { posted } = start();
    expect(posted).toEqual([{ type: "route", route: "/pricing?plan=pro#faq" }, { type: "ready" }]);
  });

  it("reports pushState and replaceState (through the shim's hook), popstate and hashchange, once each", () => {
    const { win, posted, onPage, reports } = start("/");
    posted.length = 0;
    win.history.pushState(null, "", "/about");
    reports.check();
    reports.check();
    win.history.replaceState(null, "", "/about#team");
    reports.check();
    win.history.pushState(null, "", "/#/app/settings");
    win.dispatchEvent(plainEvent(win, "popstate", false));
    win.dispatchEvent(plainEvent(win, "hashchange", false));
    expect(posted).toEqual([
      { type: "route", route: "/about" },
      { type: "route", route: "/about#team" },
      { type: "route", route: "/#/app/settings" },
    ]);
    // A jump to a spot on the same page isn't a new page; a routing hash is.
    expect(onPage).toHaveBeenCalledTimes(2);
  });

  it("says it's navigating on pagehide", () => {
    const { win, posted } = start();
    win.dispatchEvent(plainEvent(win, "pagehide", false));
    expect(posted[posted.length - 1]).toEqual({ type: "navigating" });
  });

  it("reports the browser's serialised route, and never an unsafe one", () => {
    page = openPage();
    const location = (href: string) => new URL(href) as unknown as Location;
    expect(currentRoute(location("https://t.example/a b?q=ü"))).toBe("/a%20b?q=%C3%BC");
    expect(currentRoute(location("https://t.example//evil.example/x"))).toBeNull();
  });
});
