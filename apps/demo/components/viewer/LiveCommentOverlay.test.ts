// @vitest-environment happy-dom
import type { ParentMessage } from "@pinpoint/live-overlay/protocol";
import { act, createElement, createRef, type RefObject } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { LIVE_COPY } from "@/lib/live/live-outcome";
import { LiveCommentOverlay, PROBE_DELAY_MS } from "./LiveCommentOverlay";
import { LiveFitContext } from "./live-fit";
import type { LivePlacing } from "./use-live-frame";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("@/lib/last-input", () => ({ lastInputWasKeyboard: () => true }));

const VIEWPORT = { width: 1000, height: 500 };
/** An element's box, as a probe answers with it. */
const VIEWPORT_RECT = { x: 0, y: 0, width: 10, height: 10 };

let container: HTMLDivElement;
let root: Root;
let post: Mock<(message: ParentMessage) => boolean>;
let onExit: Mock<() => void>;
let hear: ((message: LivePlacing) => void) | null;
let frameNode: HTMLIFrameElement;
let layerRef: RefObject<HTMLDivElement | null>;

function render(focusAfter?: () => void, pinless = false, placingAgain = false) {
  act(() =>
    root.render(
      createElement(
        LiveFitContext.Provider,
        { value: { scale: 0.5, viewport: VIEWPORT } },
        createElement(LiveCommentOverlay, {
          frame: {
            post,
            frameOf: () => frameNode,
            listenPlacing: (listener) => {
              hear = listener;
              return () => {
                hear = null;
              };
            },
          },
          onExit,
          focusAfter,
          pinless,
          placingAgain,
          ref: layerRef,
        }),
      ),
    ),
  );
}

const layer = () => container.querySelector<HTMLElement>('[data-testid="live-comment-overlay"]')!;
const crosshair = () => container.querySelector<HTMLElement>('[data-testid="crosshair"]');
const readout = () => container.querySelector('[data-testid="live-probe-readout"]')?.textContent;
const sent = (type: ParentMessage["type"]) =>
  post.mock.calls.map(([message]) => message).filter((message) => message.type === type);

function press(key: string, shiftKey = false) {
  act(() => {
    layer().dispatchEvent(new KeyboardEvent("keydown", { key, shiftKey, bubbles: true }));
  });
}

function rest() {
  act(() => {
    vi.advanceTimersByTime(PROBE_DELAY_MS);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  post = vi.fn<(message: ParentMessage) => boolean>(() => true);
  onExit = vi.fn<() => void>();
  hear = null;
  layerRef = createRef<HTMLDivElement>();
  container = document.createElement("div");
  // happy-dom loads no frames: a focusable stand-in for the live frame.
  frameNode = document.createElement("button") as unknown as HTMLIFrameElement;
  document.body.append(container, frameNode);
  root = createRoot(container);
  render();
  act(() => layer().focus());
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  frameNode.remove();
  vi.useRealTimers();
});

describe("LiveCommentOverlay (M3, D34)", () => {
  it("is the comment canvas, described by W45, and starts its crosshair in the middle", () => {
    expect(layer().getAttribute("role")).toBe("application");
    expect(layer().getAttribute("aria-label")).toBe("Comment canvas");
    const help = document.getElementById(layer().getAttribute("aria-describedby")!);
    expect(help?.textContent).toMatch(/^Click or tap an element on the site to comment on it\./);
    expect(crosshair()?.style.left).toBe("50%");
    expect(crosshair()?.style.top).toBe("50%");
  });

  it("gives no W45 while a pin is placed again, whose Escape cancels (W47b)", () => {
    render(undefined, false, true);
    expect(layer().hasAttribute("aria-describedby")).toBe(false);
    expect(container.textContent).not.toMatch(/Escape leaves Comment mode/);
    render();
    expect(document.getElementById(layer().getAttribute("aria-describedby")!)).not.toBeNull();
  });

  it("asks what's under the crosshair once it rests, in the frame's CSS px", () => {
    press("ArrowRight");
    press("ArrowDown", true);
    expect(sent("probe-at")).toEqual([]);
    rest();
    expect(sent("probe-at")).toEqual([{ type: "probe-at", x: 520, y: 300 }]);
    expect(crosshair()?.style.left).toBe("52%");
    expect(crosshair()?.style.top).toBe("60%");
  });

  it("reads the answer out politely, and says when nothing's there (W44)", () => {
    rest();
    act(() => hear?.({ type: "probe-result", label: 'button "Buy"', rect: VIEWPORT_RECT }));
    expect(readout()).toBe('button "Buy"');
    press("ArrowLeft");
    rest();
    act(() => hear?.({ type: "probe-result", none: true }));
    expect(readout()).toBe("No element here");
  });

  it("ignores a probe answer it never asked for", () => {
    act(() => hear?.({ type: "probe-result", label: "Planted", rect: VIEWPORT_RECT }));
    expect(readout()).toBe("");
  });

  it("places a pin under the crosshair on Enter", () => {
    press("ArrowUp");
    press("Enter");
    expect(sent("place-at")).toEqual([{ type: "place-at", x: 500, y: 240 }]);
  });

  it("scrolls the site with Page Up/Down, Home and End, and asks again after", () => {
    rest();
    post.mockClear();
    press("PageDown");
    press("PageUp");
    press("Home");
    press("End");
    expect(sent("scroll")).toEqual([
      { type: "scroll", unit: "page", direction: 1 },
      { type: "scroll", unit: "page", direction: -1 },
      { type: "scroll", unit: "home", direction: -1 },
      { type: "scroll", unit: "end", direction: 1 },
    ]);
    rest();
    expect(sent("probe-at")).toHaveLength(1);
  });

  it("leaves Comment mode on Escape, and lets other keys through", () => {
    press("h");
    expect(onExit).not.toHaveBeenCalled();
    press("Escape");
    expect(onExit).toHaveBeenCalledTimes(1);
  });

  it("drops the crosshair and its readout when focus leaves", () => {
    rest();
    act(() => hear?.({ type: "probe-result", label: "Heading", rect: VIEWPORT_RECT }));
    act(() => layer().blur());
    expect(crosshair()).toBeNull();
    expect(readout()).toBe("");
  });

  it("tells the site to drop its outline when focus leaves, and when it goes", () => {
    act(() => layer().blur());
    expect(sent("probe-clear")).toHaveLength(1);
    act(() => root.render(null));
    expect(sent("probe-clear")).toHaveLength(2);
  });

  it("on a page with no pins, asks nothing and says why on focus and on Enter (W60)", () => {
    act(() => layer().blur());
    render(undefined, true);
    post.mockClear();
    act(() => layer().focus());
    expect(readout()?.trim()).toBe(LIVE_COPY.pinless);
    const first = readout();
    rest();
    press("Enter");
    expect(sent("probe-at")).toEqual([]);
    expect(sent("place-at")).toEqual([]);
    expect(readout()?.trim()).toBe(LIVE_COPY.pinless);
    expect(readout()).not.toBe(first);
  });

  it("hands focus on as it leaves with it (Escape, C), never dropping it to the page", () => {
    const focusAfter = vi.fn<() => void>();
    render(focusAfter);
    expect(document.activeElement).toBe(layer());
    expect(focusAfter).not.toHaveBeenCalled();
    act(() => root.render(null));
    expect(focusAfter).toHaveBeenCalledTimes(1);
  });

  it("leaves focus alone when it goes without it", () => {
    const focusAfter = vi.fn<() => void>();
    render(focusAfter);
    act(() => frameNode.focus());
    act(() => root.render(null));
    expect(focusAfter).not.toHaveBeenCalled();
  });

  it("takes focus back when a click in the page took it into the frame (M3, D34)", () => {
    act(() => frameNode.focus());
    act(() => {
      window.dispatchEvent(new Event("blur"));
      vi.runOnlyPendingTimers();
    });
    expect(document.activeElement).toBe(layer());
  });
});
