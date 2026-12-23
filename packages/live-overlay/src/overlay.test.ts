import { afterEach, describe, expect, it, vi } from "vitest";
import { startOverlay } from "./overlay";
import type { OverlayMessage } from "./protocol";
import { fire, openPage, TICKET_ORIGIN, type TestPage } from "./test/page";

const APP = "https://squintreview.app";
const CONFIG = {
  appOrigin: APP,
  expiresAt: Date.now() + 60_000,
  upstreamOrigin: "https://acme.example",
};

let page: TestPage;

afterEach(() => page.close());

function framed() {
  page = openPage(`${TICKET_ORIGIN}/pricing`, '<button id="cta">Start free trial</button>');
  const { win, doc } = page;
  const parent = { postMessage: vi.fn() };
  Object.defineProperty(win, "parent", { value: parent, configurable: true });
  startOverlay(win, CONFIG, { onHistoryChange: vi.fn() });
  const cta = doc.getElementById("cta") as HTMLElement;
  vi.spyOn(cta, "getBoundingClientRect").mockReturnValue(
    DOMRect.fromRect({ x: 0, y: 0, width: 200, height: 100 }),
  );
  vi.spyOn(doc, "elementFromPoint").mockReturnValue(cta);
  /** A message as the browser delivers it (trusted); a page's own dispatch isn't. */
  const send = (data: unknown, origin = APP, source: unknown = parent, trusted = true) => {
    const event = new win.MessageEvent("message", {
      data,
      origin,
      source: source as MessageEventSource,
    });
    if (trusted) Object.defineProperty(event, "isTrusted", { value: true });
    return win.dispatchEvent(event);
  };
  const posted = () => parent.postMessage.mock.calls.map((call) => call[0] as OverlayMessage);
  const click = () => fire(cta, "click", { clientX: 50, clientY: 20 });
  return { win, parent, send, posted, click };
}

describe("the overlay in the viewer's frame", () => {
  it("reports its route and readiness to the app's origin only", () => {
    const { parent, posted } = framed();
    expect(posted()).toEqual([{ type: "route", route: "/pricing" }, { type: "ready" }]);
    for (const call of parent.postMessage.mock.calls) expect(call[1]).toBe(APP);
  });

  it("takes Comment mode from its parent on the app's origin, and places a pin on click", () => {
    const { send, posted, click } = framed();
    send({ type: "mode", mode: "comment" });
    click();
    expect(posted().find((message) => message.type === "pin-placed")).toMatchObject({
      type: "pin-placed",
      route: "/pricing",
      viewport: { width: 1000, height: 800 },
      anchor: { selector: "#cta", xPct: 25, yPct: 20, label: 'button "Start free trial"' },
    });
  });

  it.each([
    ["the wrong origin", "https://evil.example", false],
    ["the ticket's own origin", TICKET_ORIGIN, false],
    ["the wrong source", APP, true],
  ])("ignores a message from %s", (_case, origin, otherSource) => {
    const { parent, send, posted, click } = framed();
    send({ type: "mode", mode: "comment" }, origin, otherSource ? {} : parent);
    click();
    expect(posted().some((message) => message.type === "pin-placed")).toBe(false);
  });

  it("tells the parent when `focus-pin` finds no marker to focus", () => {
    const { send, posted } = framed();
    send({ type: "focus-pin", id: "c1" });
    expect(posted()).toContainEqual({ type: "focus-missed" });
  });

  it("ignores a message the page dispatches itself, whatever its source and origin", () => {
    const { parent, send, posted, click } = framed();
    send({ type: "mode", mode: "comment" }, APP, parent, false);
    click();
    expect(posted().some((message) => message.type === "pin-placed")).toBe(false);
  });

  it("probes and places by keyboard only in Comment mode", () => {
    const { send, posted } = framed();
    send({ type: "probe-at", x: 50, y: 20 });
    send({ type: "place-at", x: 50, y: 20 });
    expect(posted().map((message) => message.type)).toEqual(["route", "ready"]);
    send({ type: "mode", mode: "comment" });
    send({ type: "probe-at", x: 50, y: 20 });
    send({ type: "place-at", x: 50, y: 20 });
    expect(posted().map((message) => message.type)).toEqual([
      "route",
      "ready",
      "probe-result",
      "pin-placed",
    ]);
  });

  it("clears the crosshair's outline when its parent says the crosshair left", () => {
    const { win, send } = framed();
    const attach = vi.spyOn(win.HTMLElement.prototype, "attachShadow");
    send({ type: "mode", mode: "comment" });
    send({ type: "probe-at", x: 50, y: 20 });
    const results = attach.mock.results;
    const shadow = results[results.length - 1]?.value as ShadowRoot;
    const ring = shadow.firstElementChild as HTMLElement;
    expect(ring.style.opacity).toBe("1");
    send({ type: "probe-clear" });
    expect(ring.style.opacity).toBe("0");
  });

  it("follows a safe route from its parent and refuses the rest (B3)", () => {
    const { win, send } = framed();
    const assign = vi.spyOn(win.location, "assign").mockImplementation(() => undefined);
    send({ type: "navigate", route: "//evil.example/x" });
    send({ type: "navigate", route: "https://evil.example/" });
    send({ type: "navigate", route: "/about" });
    expect(assign).toHaveBeenCalledExactlyOnceWith(`${TICKET_ORIGIN}/about`);
  });
});
