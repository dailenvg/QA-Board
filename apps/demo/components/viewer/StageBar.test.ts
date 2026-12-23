// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StageBar } from "./StageBar";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// happy-dom's Web Animations cancel with an unhandled AbortError on unmount: motion falls back
// to its own frame loop without them.
Reflect.deleteProperty(Element.prototype, "animate");

let container: HTMLDivElement;
let root: Root;

function renderSnapshotBar(onBackToLive: () => void) {
  act(() =>
    root.render(
      createElement(StageBar, {
        shown: "snapshot",
        onPick: vi.fn(),
        liveUnavailable: null,
        live: null,
        snapshot: null,
        snapshotNotes: null,
        onBackToLive,
        pinsStatus: "",
        notice: null,
        retrying: false,
        onRetry: vi.fn(),
        onUseSnapshot: vi.fn(),
        onReloadAfterEnd: vi.fn(),
        reloadingAfterEnd: false,
        barRef: null,
      }),
    ),
  );
}

const byTestId = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`);

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("StageBar", () => {
  it("puts focus on Live site in the switch after Back to live site, not on the page", () => {
    const onBackToLive = vi.fn();
    renderSnapshotBar(onBackToLive);
    const back = byTestId("back-to-live");
    back?.focus();
    act(() => back?.click());
    expect(onBackToLive).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(byTestId("surface-live"));
  });
});
