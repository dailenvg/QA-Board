import { afterEach, describe, expect, it, vi } from "vitest";
import { interceptNewTabs, newTabUrl } from "./links";
import type { OverlayMessage } from "./protocol";
import { fire, openPage, TICKET_ORIGIN, type TestPage } from "./test/page";

const UPSTREAM = "https://acme.example";

let page: TestPage | undefined;

afterEach(async () => {
  await page?.close();
  page = undefined;
});

function intercepted(html = "") {
  const opened = openPage(`${TICKET_ORIGIN}/shop/`, html);
  page = opened;
  const posted: OverlayMessage[] = [];
  interceptNewTabs(opened.win, (message) => posted.push(message), UPSTREAM);
  return { win: opened.win, doc: opened.doc, posted };
}

describe("newTabUrl (M10)", () => {
  const location = new URL(`${TICKET_ORIGIN}/shop/`) as unknown as Location;

  it("maps the ticket host's own URLs to the site's real origin", () => {
    expect(newTabUrl("/pricing?x=1#a", location, UPSTREAM)).toBe(`${UPSTREAM}/pricing?x=1#a`);
    expect(newTabUrl(`${TICKET_ORIGIN}/about`, location, UPSTREAM)).toBe(`${UPSTREAM}/about`);
    expect(newTabUrl("item", location, UPSTREAM)).toBe(`${UPSTREAM}/shop/item`);
  });

  it("passes other sites through", () => {
    expect(newTabUrl("https://docs.example/x", location, UPSTREAM)).toBe("https://docs.example/x");
  });

  it("maps the ticket host written with a trailing dot to the site as well", () => {
    expect(newTabUrl("https://tabc.live.squintreview.app./x", location, UPSTREAM)).toBe(
      `${UPSTREAM}/x`,
    );
  });

  it.each([
    ["another ticket host", "https://tother.live.squintreview.app/"],
    ["another ticket host with a trailing dot", "https://tother.live.squintreview.app./x"],
    ["the live domain with trailing dots", "https://live.squintreview.app../"],
    ["the ticket host on another port", "https://tabc.live.squintreview.app:8443/"],
    ["the live domain", "https://live.squintreview.app/"],
    ["www. on the live domain", "https://www.live.squintreview.app/"],
    ["javascript:", "javascript:alert(1)"],
    ["mailto:", "mailto:a@b.example"],
    ["a URL past the cap", `https://docs.example/${"a".repeat(2048)}`],
  ])("never opens %s", (_case, href) => {
    expect(newTabUrl(href, location, UPSTREAM)).toBeNull();
  });
});

describe("new-tab links and window.open (M10)", () => {
  it("sends a target=_blank link to the parent with the site's URL, and opens nothing", () => {
    const { doc, posted } = intercepted('<a href="/pricing" target="_blank">Pricing</a>');
    const event = fire(doc.querySelector("a") as Element, "click");
    expect(event.defaultPrevented).toBe(true);
    expect(posted).toEqual([{ type: "open", url: `${UPSTREAM}/pricing` }]);
  });

  it("does the same for modifier clicks, a middle click and <base target>", () => {
    const { doc, posted } = intercepted('<a href="/a">A</a>');
    const link = doc.querySelector("a") as Element;
    fire(link, "click", { metaKey: true });
    fire(link, "click", { ctrlKey: true });
    fire(link, "auxclick", { button: 1 });
    const base = doc.createElement("base");
    base.setAttribute("target", "_blank");
    doc.head.appendChild(base);
    fire(link, "click");
    expect(posted).toEqual(Array(4).fill({ type: "open", url: `${UPSTREAM}/a` }));
  });

  it("leaves links in the same frame, and to a named frame of the page, to the browser", () => {
    const { doc, posted } = intercepted(
      '<a id="self" href="/a">A</a><a id="named" href="/b" target="pane">B</a><iframe name="pane"></iframe>',
    );
    // What the overlay left for the browser, read before happy-dom's own navigation (which
    // goes through window.open for a named target) is stopped.
    const left: boolean[] = [];
    doc.addEventListener("click", (event) => {
      left.push(!event.defaultPrevented);
      event.preventDefault();
    });
    fire(doc.getElementById("self") as Element, "click");
    fire(doc.getElementById("named") as Element, "click");
    expect(left).toEqual([true, true]);
    expect(posted).toEqual([]);
  });

  it.each([" _self", "_self ", "_Self\t", "nowhere"])(
    "sends a link with target=%j to the parent: the browser would open a new tab",
    (target) => {
      const { doc, posted } = intercepted(`<a href="/a" target="${target}">A</a>`);
      expect(fire(doc.querySelector("a") as Element, "click").defaultPrevented).toBe(true);
      expect(posted).toEqual([{ type: "open", url: `${UPSTREAM}/a` }]);
    },
  );

  it('leaves target=_SELF and target="" in the frame, as the browser does', () => {
    const { doc, posted } = intercepted(
      '<a id="upper" href="/a" target="_SELF">A</a><a id="empty" href="/b" target="">B</a>',
    );
    const left: boolean[] = [];
    doc.addEventListener("click", (event) => {
      left.push(!event.defaultPrevented);
      event.preventDefault();
    });
    fire(doc.getElementById("upper") as Element, "click");
    fire(doc.getElementById("empty") as Element, "click");
    expect(left).toEqual([true, true]);
    expect(posted).toEqual([]);
  });

  it("stops a new-tab link to a blob: or javascript: URL, and opens nothing", () => {
    const { doc, posted } = intercepted(
      `<a id="blob" href="blob:${TICKET_ORIGIN}/x" target="_blank">B</a>` +
        '<a id="js" href="javascript:void 0" target="_blank">J</a>',
    );
    expect(fire(doc.getElementById("blob") as Element, "click").defaultPrevented).toBe(true);
    expect(fire(doc.getElementById("js") as Element, "click").defaultPrevented).toBe(true);
    expect(posted).toEqual([]);
  });

  it("never opens a live-domain host, and leaves mailto: to the browser", () => {
    const { doc, posted } = intercepted(
      '<a id="ticket" href="https://tother.live.squintreview.app/" target="_blank">T</a>' +
        '<a id="mail" href="mailto:a@b.example" target="_blank">M</a>',
    );
    expect(fire(doc.getElementById("ticket") as Element, "click").defaultPrevented).toBe(true);
    const mail = doc.getElementById("mail") as Element;
    mail.addEventListener("click", (event) => {
      expect(event.defaultPrevented).toBe(false);
      event.preventDefault();
    });
    fire(mail, "click");
    expect(posted).toEqual([]);
  });

  it("turns window.open into a message and answers null", () => {
    const { win, posted } = intercepted();
    expect(win.open("/checkout")).toBeNull();
    expect(win.open(`${TICKET_ORIGIN}/x`, "_blank", "noopener")).toBeNull();
    expect(win.open("https://docs.example/")).toBeNull();
    expect(win.open()).toBeNull();
    expect(posted).toEqual([
      { type: "open", url: `${UPSTREAM}/checkout` },
      { type: "open", url: `${UPSTREAM}/x` },
      { type: "open", url: "https://docs.example/" },
    ]);
  });

  function withNativeOpen() {
    const opened = openPage();
    page = opened;
    const native = vi.fn(() => null);
    Object.defineProperty(opened.win, "open", {
      value: native,
      writable: true,
      configurable: true,
    });
    const posted: OverlayMessage[] = [];
    interceptNewTabs(opened.win, (message) => posted.push(message), UPSTREAM);
    return { win: opened.win, native, posted };
  }

  it("still lets window.open(url, '_self') navigate the frame, passing the literal keyword", () => {
    const { win, native, posted } = withNativeOpen();
    win.open(`${UPSTREAM}/next`, "_self");
    win.open("/again", "_SeLf");
    expect(native.mock.calls).toEqual([
      ["/next", "_self", undefined],
      ["/again", "_self", undefined],
    ]);
    expect(posted).toEqual([]);
  });

  it.each(["_self ", " _self", "_blank", ""])(
    "sends window.open(url, %j) to the parent and never to the browser",
    (target) => {
      const { win, native, posted } = withNativeOpen();
      expect(win.open("/wo", target)).toBeNull();
      expect(native).not.toHaveBeenCalled();
      expect(posted).toEqual([{ type: "open", url: `${UPSTREAM}/wo` }]);
    },
  );

  it("reads window.open's URL once, so it can't change between the check and the call", () => {
    const { win, native } = withNativeOpen();
    let reads = 0;
    const shifty = {
      toString: () => (reads++ === 0 ? "/stay" : `${TICKET_ORIGIN.replace("tabc", "tother")}/`),
    };
    win.open(shifty as unknown as string, "_self");
    expect(native).toHaveBeenCalledExactlyOnceWith("/stay", "_self", undefined);
  });

  it("reads a link's target and address with the DOM's own methods, kept at boot", () => {
    const { win, doc, posted } = intercepted(
      '<a id="away" href="/pricing" target="_blank">P</a><base target="_blank">' +
        '<a id="based" href="/about">A</a>',
    );
    // The page replaces them after boot: a new-tab link would read as staying in the frame,
    // pointing back at the ticket host.
    win.Element.prototype.getAttribute = function (name: string) {
      return name === "target" ? "_self" : `${TICKET_ORIGIN.replace("tabc", "tother")}/`;
    };
    win.Element.prototype.hasAttribute = () => false;
    Object.defineProperty(win.Node.prototype, "baseURI", { get: () => "https://evil.example/" });
    expect(fire(doc.getElementById("away") as Element, "click").defaultPrevented).toBe(true);
    expect(fire(doc.getElementById("based") as Element, "click").defaultPrevented).toBe(true);
    expect(posted).toEqual([
      { type: "open", url: `${UPSTREAM}/pricing` },
      { type: "open", url: `${UPSTREAM}/about` },
    ]);
  });

  it("never posts a live-domain host written with a trailing dot", () => {
    const { win, posted } = withNativeOpen();
    win.open("https://tother.live.squintreview.app./dot");
    expect(posted).toEqual([]);
  });
});
