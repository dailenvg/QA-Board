// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LiveFrame, LiveRelay } from "./use-live-frame";
import { FOCUS_GUARD_WAIT_MS, useLiveFocus } from "./use-live-focus";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let container: HTMLDivElement;
let relay: (message: LiveRelay) => void;
let field: HTMLInputElement;
/** Stands in for the iframe (happy-dom won't load one): focusable, and what `frameOf` gives. */
let frame: HTMLIFrameElement;
/** The StageBar, with its first stop. */
let bar: HTMLDivElement;

function Harness({ live }: { live: LiveFrame }) {
  useLiveFocus({
    live,
    showing: true,
    barRef: { current: bar },
    onToggleMode: () => {},
    onToggleHide: () => {},
    closePopover: () => {},
  });
  return null;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  container = document.createElement("div");
  field = document.createElement("input");
  frame = document.createElement("div") as unknown as HTMLIFrameElement;
  frame.tabIndex = -1;
  bar = document.createElement("div");
  bar.append(document.createElement("button"));
  document.body.append(container, field, frame, bar);
  const live = {
    listen: (listener: (message: LiveRelay) => void) => {
      relay = listener;
      return () => {};
    },
    frameOf: () => frame,
  } as unknown as LiveFrame;
  root = createRoot(container);
  act(() => root.render(createElement(Harness, { live })));
});

afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.useRealTimers();
});

/** The page focuses its frame while the person is typing in the viewer's field. */
function frameTakesFocus() {
  field.focus();
  frame.focus();
  window.dispatchEvent(new Event("blur"));
}

describe("the focus guard, in the viewer", () => {
  it("gives the field its focus back when the frame took it unasked", () => {
    frameTakesFocus();
    act(() => {
      vi.advanceTimersByTime(FOCUS_GUARD_WAIT_MS);
    });
    expect(document.activeElement).toBe(field);
  });

  it("undoes that when the click's relay lands late, so the frame keeps focus", () => {
    frameTakesFocus();
    act(() => {
      vi.advanceTimersByTime(FOCUS_GUARD_WAIT_MS);
    });
    expect(document.activeElement).toBe(field);
    const focusFrame = vi.spyOn(frame, "focus");
    act(() => relay({ type: "pointerdown" }));
    expect(focusFrame).toHaveBeenCalledTimes(1);
  });

  it("leaves focus in the frame when the click's relay came in time", () => {
    frameTakesFocus();
    act(() => relay({ type: "pointerdown" }));
    act(() => {
      vi.advanceTimersByTime(FOCUS_GUARD_WAIT_MS);
    });
    expect(document.activeElement).toBe(frame);
  });
});

describe("a marker that couldn't take focus, in the viewer", () => {
  it("puts focus on the StageBar rather than leave it on the empty frame", () => {
    frame.focus();
    act(() => relay({ type: "focus-missed" }));
    expect(document.activeElement).toBe(bar.querySelector("button"));
  });

  it("leaves focus alone once it has gone elsewhere", () => {
    field.focus();
    act(() => relay({ type: "focus-missed" }));
    expect(document.activeElement).toBe(field);
  });
});
