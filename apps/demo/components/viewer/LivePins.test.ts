// @vitest-environment happy-dom
import type { PinReport } from "@pinpoint/live-overlay/protocol";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { PinNumber } from "@/lib/store/pin-numbers";
import type { Comment } from "@/lib/store/types";
import { LiveFitContext } from "./live-fit";
import { LivePins } from "./LivePins";
import type { Draft } from "./types";
import type { LiveTracking } from "./use-live-tracking";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// happy-dom's Web Animations cancel with an unhandled AbortError on unmount: motion falls back
// to its own frame loop without them.
Reflect.deleteProperty(Element.prototype, "animate");

const POPOVER_ID = "popover";
const VIEWPORT = { width: 1000, height: 500 };
const PIN: Comment = {
  id: "c1",
  projectId: "p",
  x: 10,
  y: 20,
  body: "b",
  author: "Ana",
  status: "active",
  createdAt: 1,
  updatedAt: 1,
};
const NUMBERS: ReadonlyMap<string, PinNumber> = new Map([
  ["c1", { number: 1, teamOnly: false, label: "1" }],
]);

interface Scene {
  route?: string;
  /** Where the overlay reported the pin, in frame px from the top; none for not yet reported. */
  y?: number;
  hidden?: boolean;
  openId?: string | null;
  draft?: Draft | null;
}

const ANCHOR = { selector: "#buy", xPct: 50, yPct: 50, viewportXPct: 30, viewportYPct: 40 };

/** A draft placed on `route` of the live site. */
const draftOn = (route: string): Draft => ({
  x: 30,
  y: 40,
  body: "",
  surfaceKey: `live:${route}`,
  snapshotId: null,
  pageId: null,
  live: { route, anchor: ANCHOR, viewport: { width: 1000, height: 500 }, breakpoint: "desktop" },
  commentId: "d1",
  sending: false,
  error: null,
  crop: null,
});

let container: HTMLDivElement;
let root: Root;
let reveal: Mock<(id: string) => void>;
let focusPin: Mock<(id: string) => boolean>;
let focusBar: Mock<() => void>;
let onLeave: Mock<() => void>;
let track: Mock<LiveTracking["track"]>;

function tracking(y: number | undefined): LiveTracking {
  const reports = new Map<string, PinReport>(
    y === undefined ? [] : [["c1", { id: "c1", x: 100, y, state: "attached" }]],
  );
  return {
    frame: {} as LiveTracking["frame"],
    reports,
    anchors: new Map([...reports].map(([id, report]) => [id, report.state])),
    resizing: false,
    track,
    mark: vi.fn(),
    fit: vi.fn(),
    reveal,
    onPick: () => () => undefined,
    focusPin,
    pointOf: () => null,
    shows: () => false,
    isOutOfView: () => false,
    frameViewport: () => VIEWPORT,
  };
}

function render({ route = "/", y, hidden = false, openId = null, draft = null }: Scene = {}) {
  act(() =>
    root.render(
      createElement(
        LiveFitContext.Provider,
        { value: { scale: 1, viewport: VIEWPORT } },
        createElement(LivePins, {
          pins: [PIN],
          numbers: NUMBERS,
          tracking: tracking(y),
          draft,
          hidden,
          route,
          focusBar,
          popoverId: POPOVER_ID,
          selectedId: openId,
          openId,
          onPick: vi.fn(),
          onLeave,
          popover: () =>
            createElement(
              "div",
              { id: POPOVER_ID },
              createElement("button", { type: "button", "data-testid": "in-popover" }),
            ),
        }),
      ),
    ),
  );
}

const byTestId = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const announced = () => byTestId("live-route-status")?.textContent;

beforeEach(() => {
  reveal = vi.fn<(id: string) => void>();
  focusPin = vi.fn<(id: string) => boolean>(() => true);
  focusBar = vi.fn<() => void>();
  onLeave = vi.fn<() => void>();
  track = vi.fn<LiveTracking["track"]>();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
});

describe("LivePins: Now on (U28)", () => {
  it("says the new page once it has held for 400 ms, as pins key it", () => {
    vi.useFakeTimers();
    render({ route: "/" });
    render({ route: "/pricing/?utm_source=mail" });
    act(() => {
      vi.advanceTimersByTime(399);
    });
    expect(announced()).toBe("");
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(announced()).toBe("Now on /pricing");
  });

  it("says nothing for a there-and-back inside the window", () => {
    vi.useFakeTimers();
    render({ route: "/a" });
    render({ route: "/b" });
    act(() => {
      vi.advanceTimersByTime(200);
    });
    render({ route: "/a" });
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(announced()).toBe("");
  });
});

describe("LivePins: focus (WCAG 2.4.3)", () => {
  it("follows an edge pill to the marker it reveals", () => {
    render({ y: -200 });
    act(() => byTestId("live-edge-above")?.click());
    expect(reveal).toHaveBeenCalledWith("c1");
    expect(focusPin).toHaveBeenCalledWith("c1");
    expect(focusBar).not.toHaveBeenCalled();
  });

  it("goes to the StageBar when the frame can't take it", () => {
    focusPin.mockReturnValue(false);
    render({ y: 900 });
    act(() => byTestId("live-edge-below")?.click());
    expect(focusBar).toHaveBeenCalledTimes(1);
  });

  it("goes to the StageBar, not a marker past the edge, when its pin scrolls out", () => {
    render({ y: 100, openId: "c1" });
    byTestId("in-popover")?.focus();
    render({ y: -200, openId: "c1" });
    expect(focusPin).not.toHaveBeenCalled();
    expect(focusBar).toHaveBeenCalledTimes(1);
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it("goes to the StageBar when Hide pins closes the popover", () => {
    render({ y: 100, openId: "c1" });
    byTestId("in-popover")?.focus();
    render({ y: 100, openId: "c1", hidden: true });
    expect(focusPin).not.toHaveBeenCalled();
    expect(focusBar).toHaveBeenCalledTimes(1);
  });

  it("leaves focus alone when it wasn't in the popover", () => {
    render({ y: 100, openId: "c1" });
    render({ y: -200, openId: "c1" });
    expect(focusPin).not.toHaveBeenCalled();
    expect(focusBar).not.toHaveBeenCalled();
  });
});

describe("LivePins: a draft placed on the page (U32)", () => {
  it("is tracked with the pins on its own page, and keeps the popover closed", () => {
    render({ route: "/pricing", y: 100, openId: "c1", draft: draftOn("/pricing") });
    expect(track).toHaveBeenLastCalledWith([PIN], { id: "d1", anchor: ANCHOR });
    expect(byTestId("in-popover")).toBeNull();
  });

  it("isn't tracked on another page, where it has nothing to follow", () => {
    render({ route: "/", draft: draftOn("/pricing") });
    expect(track).toHaveBeenLastCalledWith([PIN], null);
  });
});
