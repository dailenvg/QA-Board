// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LiveEdgeMarkers } from "./LiveEdgeMarkers";
import type { EdgeMarkers } from "./live-pins";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// happy-dom's Web Animations cancel with an unhandled AbortError on unmount: motion falls back
// to its own frame loop without them.
Reflect.deleteProperty(Element.prototype, "animate");

const ABOVE: EdgeMarkers = { above: { count: 2, nearestId: "c1" }, below: null };
const NONE: EdgeMarkers = { above: null, below: null };

let container: HTMLDivElement;
let root: Root;

function render(markers: EdgeMarkers) {
  act(() => root.render(createElement(LiveEdgeMarkers, { markers, onReveal: vi.fn() })));
}

const above = () => container.querySelector('[data-testid="live-edge-above"]');

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("LiveEdgeMarkers", () => {
  it("fades a pill out when it goes (Hide pins), rather than dropping it", async () => {
    render(ABOVE);
    expect(above()?.getAttribute("data-count")).toBe("2");
    render(NONE);
    // Still there, leaving (AnimatePresence), then gone once its exit has run.
    expect(above()).not.toBeNull();
    await vi.waitFor(() => expect(above()).toBeNull());
  });
});
