import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { interceptNewTabs } from "./links";
import type { OverlayMessage } from "./protocol";
import { openPage, TICKET_ORIGIN, type TestPage } from "./test/page";

/**
 * One page for the whole file: happy-dom shares `HTMLFormElement.prototype`
 * between windows, and the shim locks `submit` on it for good.
 */

const UPSTREAM = "https://acme.example";

let page: TestPage;
const posted: OverlayMessage[] = [];
/** Whether each submission reached the page's own listeners still allowed to go ahead. */
const allowed: boolean[] = [];

beforeAll(() => {
  page = openPage(`${TICKET_ORIGIN}/shop/`);
  interceptNewTabs(page.win, (message) => posted.push(message), UPSTREAM);
  // Read what the overlay left, then stop happy-dom's own navigation.
  page.doc.addEventListener("submit", (event) => {
    allowed.push(!event.defaultPrevented);
    event.preventDefault();
  });
});

afterAll(() => page.close());

beforeEach(() => {
  posted.length = 0;
  allowed.length = 0;
  page.doc.head.querySelectorAll("base").forEach((base) => base.remove());
});

function form(html: string): HTMLFormElement {
  page.doc.body.innerHTML = html;
  return page.doc.querySelector("form") as HTMLFormElement;
}

function submitter(): HTMLButtonElement {
  return page.doc.querySelector("button") as HTMLButtonElement;
}

describe("forms aimed at a new tab (M10)", () => {
  it("sends a GET form with target=_blank to the parent, query and all, on the site's origin", () => {
    form(
      '<form action="/search" target="_blank"><input name="q" value="red shoes"></form>',
    ).requestSubmit();
    expect(allowed).toEqual([false]);
    expect(posted).toEqual([{ type: "open", url: `${UPSTREAM}/search?q=red+shoes` }]);
  });

  it.each([" _self", "_self ", "nowhere"])(
    "does the same for target=%j, which the browser opens in a new tab",
    (target) => {
      form(
        `<form action="/a" target="${target}"><input name="x" value="1"></form>`,
      ).requestSubmit();
      expect(posted).toEqual([{ type: "open", url: `${UPSTREAM}/a?x=1` }]);
    },
  );

  it("follows a submitter's formtarget, formaction and formmethod", () => {
    const element = form(
      '<form action="/a" target="_self"><input name="x" value="1">' +
        '<button formtarget="_blank" formaction="/b">Go</button></form>',
    );
    element.requestSubmit(submitter());
    expect(posted).toEqual([{ type: "open", url: `${UPSTREAM}/b?x=1` }]);
    posted.length = 0;
    submitter().setAttribute("formmethod", "POST");
    element.requestSubmit(submitter());
    expect(allowed).toEqual([false, false]);
    expect(posted).toEqual([]);
  });

  it("follows <base target>", () => {
    page.doc.head.insertAdjacentHTML("beforeend", '<base target="_blank">');
    form('<form action="/a"></form>').requestSubmit();
    expect(posted).toEqual([{ type: "open", url: `${UPSTREAM}/a` }]);
  });

  it("drops a POST to a new tab, and a mailto: or live-domain action, opening nothing", () => {
    form('<form method="post" action="/a" target="_blank"></form>').requestSubmit();
    form('<form action="mailto:a@b.example" target="_blank"></form>').requestSubmit();
    form(
      '<form action="https://tother.live.squintreview.app./" target="_blank"></form>',
    ).requestSubmit();
    expect(allowed).toEqual([false, false, false]);
    expect(posted).toEqual([]);
  });

  it("catches form.submit(), which fires no submit event", () => {
    form('<form action="/a" target="_blank"><input name="x" value="1"></form>').submit();
    expect(posted).toEqual([{ type: "open", url: `${UPSTREAM}/a?x=1` }]);
  });

  it("reads the form's attributes, not fields that shadow them", () => {
    form(
      '<form action="/real" target="_blank"><input name="action" value="/fake">' +
        '<input name="target" value="_self"><input name="getAttribute" value="x"></form>',
    ).requestSubmit();
    expect(posted).toEqual([
      { type: "open", url: `${UPSTREAM}/real?action=%2Ffake&target=_self&getAttribute=x` },
    ]);
  });

  it("leaves forms that stay in the frame, and dialog forms, to the browser", () => {
    form('<form action="/a" target="_SELF"></form>').requestSubmit();
    form('<form action="/a"></form>').requestSubmit();
    form('<form method="dialog" target="_blank"></form>').requestSubmit();
    expect(allowed).toEqual([true, true, true]);
    expect(posted).toEqual([]);
  });
});
